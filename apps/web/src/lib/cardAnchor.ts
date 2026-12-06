/**
 * How far to lift a study card's main text so its middle, not its first
 * line, sits on the card's anchor line (#123): half its height past one
 * line, as far as the room above it allows, and never lower.
 */
export function anchorLift({
  textHeight,
  lineHeight,
  room,
}: {
  textHeight: number;
  lineHeight: number;
  room: number;
}) {
  return Math.max(0, Math.min((textHeight - lineHeight) / 2, room));
}

/**
 * Whether a face's main text, lifted onto the anchor line, and what's below
 * it end inside the face's 3:2 `height` (#142), clear of its bottom
 * padding: `top` is the border and padding above the text, `below` what
 * shares the face below it, as the back's grade, actions and notes do
 * (#149), `bottom` the padding and border below that, `liftRoom` how far
 * the text may be lifted into the padding above, and `lineHeight` the
 * anchor's line, whose middle the anchor line passes through.
 */
export function fitsCard({
  textHeight,
  lineHeight,
  liftRoom,
  top,
  below,
  bottom,
  height,
}: {
  textHeight: number;
  lineHeight: number;
  liftRoom: number;
  top: number;
  below: number;
  bottom: number;
  height: number;
}) {
  const lift = anchorLift({ textHeight, lineHeight, room: liftRoom });
  return top - lift + textHeight + below + bottom <= height;
}

/**
 * How far to lower a study card's main text, and what's asked above it,
 * below a header drawn over the card's top, Today's Review's deck name and
 * Direction Label (#151): by however far the header, with a `gap` below
 * it, reaches past the `clearance` kept above the text, and by however far
 * what's asked would reach into that clearance, with `liftRoom` below
 * zero, so neither ever touches the header. `headerBottom` is how far down
 * the face the header ends, none without one.
 */
export function headerDrop({
  headerBottom,
  clearance,
  gap,
  liftRoom,
}: {
  headerBottom: number | null;
  clearance: number;
  gap: number;
  liftRoom: number;
}) {
  if (headerBottom === null) return 0;
  return Math.max(0, headerBottom + gap - clearance) + Math.max(0, -liftRoom);
}
