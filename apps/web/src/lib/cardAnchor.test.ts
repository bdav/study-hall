import { describe, expect, it } from 'vitest';
import { anchorLift, fitsCard, headerDrop } from './cardAnchor';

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
  // above that the text may be lifted into, and nothing below the text
  const phoneFace = {
    top: 85,
    bottom: 33,
    liftRoom: 56,
    height: 239,
    below: 0,
  };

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

  it("counts what shares the face below the text, as the back's grade and actions do (#149)", () => {
    // Three lines of 36px end 190px down, and 60px below them 250px down
    expect(
      fitsCard({
        ...phoneFace,
        below: 60,
        height: 249,
        textHeight: 108,
        lineHeight: 36,
      }),
    ).toBe(false);
    expect(
      fitsCard({
        ...phoneFace,
        below: 60,
        height: 250,
        textHeight: 108,
        lineHeight: 36,
      }),
    ).toBe(true);
  });
});

describe("lowering a study card's main text below Today's Review's header (#151)", () => {
  // The band kept clear above the text, and the gap kept below a header
  const band = { clearance: 28, gap: 8 };

  it('lowers nothing without a header', () => {
    expect(headerDrop({ ...band, headerBottom: null, liftRoom: -12 })).toBe(0);
  });

  it('lowers it by the gap below a header of one line, ending at the band kept clear', () => {
    expect(headerDrop({ ...band, headerBottom: 28, liftRoom: 36 })).toBe(8);
  });

  it('lowers it by however far a taller header and its gap reach past the band', () => {
    // The deck name and a Direction Label of two lines, at 320px
    expect(headerDrop({ ...band, headerBottom: 60, liftRoom: 36 })).toBe(40);
  });

  it("lowers it too by however far what's asked would reach into the band, with no room to lift", () => {
    // A question of two lines, 12px too tall for the room above the answer
    expect(headerDrop({ ...band, headerBottom: 44, liftRoom: -12 })).toBe(36);
  });
});
