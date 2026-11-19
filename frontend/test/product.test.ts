import test from "node:test";
import assert from "node:assert/strict";
import { dashboardCampaigns, defaultAllocations, campaignNotices, contentSha256 } from "../src/product.ts";

test("all 1–8 milestone defaults have positive allocations totaling exactly 100%", () => {
  for (let count = 1; count <= 8; count++) {
    const values = defaultAllocations(count);
    assert.equal(values.length, count);
    assert.equal(values.reduce((a,b) => a+b, 0), 10_000);
    assert.ok(values.every(value => Number.isInteger(value) && value > 0));
  }
  assert.deepEqual(defaultAllocations(1), [10_000]);
  assert.throws(() => defaultAllocations(0));
  assert.throws(() => defaultAllocations(9));
  assert.throws(() => defaultAllocations(1.5));
});
const record = { address:"0xabc", creator:"0xCREATOR", title:"Solar", state:1, contribution:0n, payout:0n, refundClaimed:false, currentMilestone:0, submissionDeadline:1000n, milestones:[{status:0, votingEndsAt:0n}] };
test("creator/backer dashboards isolate owned and contributed campaigns, including disconnected state", () => {
  const owned = record, backed = {...record, address:"0xdef", creator:"0xother", contribution:30n};
  assert.deepEqual(dashboardCampaigns([owned, backed], "0xcreator", "creator"), [owned]);
  assert.deepEqual(dashboardCampaigns([owned, backed], "0xcreator", "backer"), [backed]);
  assert.deepEqual(dashboardCampaigns([owned, backed], "", "backer"), []);
});
test("notifications target participants and cover votes, outcomes, payouts, expiry and refunds with stable IDs", () => {
  assert.deepEqual(campaignNotices([record], "0xstranger", 500), []);
  assert.deepEqual(campaignNotices([record], "", 500), []);
  assert.ok(campaignNotices([record], "0xcreator", 500).some(item => /Submit evidence/.test(item.message)));
  assert.ok(campaignNotices([record], "0xcreator", 1000).some(item => /deadline missed/.test(item.message)));
  const voting = {...record, contribution:30n, milestones:[{status:1, votingEndsAt:600n}]};
  assert.ok(campaignNotices([voting], "0xbacker", 500).some(item => /Voting is open/.test(item.message)));
  const approved = {...record, payout:40n, milestones:[{status:2, votingEndsAt:600n}]};
  assert.ok(campaignNotices([approved], "0xcreator", 700).some(item => /payout/.test(item.message)));
  const refund = {...voting, state:2, refundClaimed:true};
  assert.ok(campaignNotices([refund], "0xbacker", 700).some(item => /claimed successfully/.test(item.message)));
  assert.deepEqual(campaignNotices([approved], "0xcreator", 700), campaignNotices([approved], "0xcreator", 701));
});
test("file hash commits to bytes and detects modification", async () => {
  const bytes = new TextEncoder().encode("abc").buffer;
  assert.equal(await contentSha256(bytes), "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.notEqual(await contentSha256(bytes), await contentSha256(new TextEncoder().encode("abd").buffer));
});
