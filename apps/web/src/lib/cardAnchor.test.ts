import { describe, expect, it } from 'vitest';
import { anchorLift, fitsCard } from './cardAnchor';

describe("lifting a study card's main text onto its anchor line", () => {
  it("doesn't lift one line, whose middle is on the line already", () => {
    expect(anchorLift({ textHeight: 36, lineHeight: 36, room: 80 })).toBe(0);
  });

  it('lifts text of several lines by half its height past the first', () => {
    expect(anchorLift({ textHeight: 108, lineHeight: 36, room: 80 })).toBe(36);
  });

  it('lifts no further than the room above it', () => {
    expect(anchorLift({ textHeight: 252, lineHeight: 36, room: 50 })).toBe(50);
  });

  it('never lowers it, however little room there is', () => {
    expect(anchorLift({ textHeight: 108, lineHeight: 36, room: -10 })).toBe(0);
  });
});

describe("whether a study card's main text fits its 3:2 face", () => {
  // A face 358px wide, as on a 390px phone: 239px tall, its anchor's
  // padding (and border) 85px above the text, 33px below it, with 56px
  // above that the text may be lifted into
  const phoneFace = { top: 85, bottom: 33, liftRoom: 56, height: 239 };

  it('fits text that, lifted onto the anchor line, ends above the bottom padding', () => {
    // Seven lines of 24px, lifted the full 56px: it ends 230px down
    expect(fitsCard({ ...phoneFace, textHeight: 168, lineHeight: 36 })).toBe(
      true,
    );
  });

  it('fits text that ends exactly at the bottom padding', () => {
    expect(
      fitsCard({ ...phoneFace, height: 230, textHeight: 168, lineHeight: 36 }),
    ).toBe(true);
  });

  it('refuses text that would run into the bottom padding', () => {
    // Eight lines, 254px down
    expect(fitsCard({ ...phoneFace, textHeight: 192, lineHeight: 36 })).toBe(
      false,
    );
  });

  it('lifts text only by half its height past one line, as the anchor does', () => {
    // Three lines of 36px lift 36px, not 56px, so they end 190px down
    expect(
      fitsCard({ ...phoneFace, height: 189, textHeight: 108, lineHeight: 36 }),
    ).toBe(false);
    expect(
      fitsCard({ ...phoneFace, height: 190, textHeight: 108, lineHeight: 36 }),
    ).toBe(true);
  });
});
