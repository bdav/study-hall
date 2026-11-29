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
 * Whether a face's main text, lifted onto the anchor line, ends inside the
 * face's 3:2 `height` (#142), clear of its bottom padding: `top` is the
 * border and padding above the text, `bottom` those below it, `liftRoom`
 * how far it may be lifted into the padding above, and `lineHeight` the
 * anchor's line, whose middle the anchor line passes through.
 */
export function fitsCard({
  textHeight,
  lineHeight,
  liftRoom,
  top,
  bottom,
  height,
}: {
  textHeight: number;
  lineHeight: number;
  liftRoom: number;
  top: number;
  bottom: number;
  height: number;
}) {
  const lift = anchorLift({ textHeight, lineHeight, room: liftRoom });
  return top - lift + textHeight + bottom <= height;
}
