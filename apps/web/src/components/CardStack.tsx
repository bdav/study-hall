import { type ReactNode } from 'react';

interface CardStackProps {
  queueLength: number;
  children: ReactNode;
  backChildren?: ReactNode;
  isFlipped?: boolean;
  progress?: string;
  className?: string;
  onClick?: () => void;
  /**
   * Holds each face's main text at one height, its middle on the card's
   * centre line, set from the card's width so it holds at every size, with
   * what's shown with it flowing down below (#123). Otherwise a face
   * centres what it holds.
   */
  anchored?: boolean;
  /**
   * Fitted above a phone's keyboard (#140), its height capped by what it
   * holds (`fitText` in StudyPage): it centres that clear of what's drawn
   * on its corners, and the cards stacked behind it go, as they'd show
   * below it once it gives up its 3:2 shape.
   */
  fitted?: boolean;
}

export function CardStack({
  queueLength,
  children,
  backChildren,
  isFlipped,
  progress,
  className,
  onClick,
  anchored = false,
  fitted = false,
}: CardStackProps) {
  const hasFlip = backChildren !== undefined;
  // A padding's percentage is of the card's width, and two-sevenths of the
  // width is three-sevenths (about 43%) of the 3:2 card's height: a little
  // above the middle, so the back's answer, with its grade and actions
  // below it, sits balanced on the card. Less 1.125rem, half of text-3xl's
  // 2.25rem line, so the main text's first line has its middle there. It
  // assumes the main text is text-3xl (`cardTextClasses` in StudyPage);
  // text stepped down a size to fit the card is lifted onto it by that line
  // (`anchorLineHeight` in StudyPage, #142)
  // Fitted, its top clears the edit pencil and Today's Review's deck name,
  // and its bottom the card count
  const layout = fitted
    ? 'justify-center px-5 pt-9 pb-7'
    : anchored
      ? 'justify-start p-8 pt-[calc(200%/7_-_1.125rem)]'
      : 'justify-center p-8';

  return (
    <div
      className="relative w-full max-w-md pt-3"
      style={hasFlip ? { perspective: '600px' } : undefined}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      {!fitted && queueLength > 2 && (
        <div className="absolute inset-x-2 top-0 aspect-3/2 rounded-xl border border-white/30" />
      )}
      {!fitted && queueLength > 1 && (
        <div className="absolute inset-x-1 top-1.5 aspect-3/2 rounded-xl border border-white/30" />
      )}
      {hasFlip ? (
        // The faces share one grid cell, so the card grows to fit the taller
        // face; one column as wide as the card, so long text wraps
        <div
          className="relative grid w-full grid-cols-1 transition-transform duration-500"
          style={{
            transformStyle: 'preserve-3d',
            transform: isFlipped ? 'rotateY(-180deg)' : 'rotateY(0deg)',
          }}
        >
          {/* Front face */}
          <div
            data-card-face
            className={`relative col-start-1 row-start-1 flex aspect-3/2 w-full flex-col items-center ${layout} self-stretch rounded-xl border border-white/30 bg-white/10 backdrop-blur-sm ${className ?? ''}`}
            style={{ backfaceVisibility: 'hidden' }}
            inert={isFlipped}
          >
            {children}
            {progress && (
              <span className="absolute bottom-3 right-4 text-xs text-white/50">
                {progress}
              </span>
            )}
          </div>
          {/* Back face */}
          <div
            data-card-face
            className={`relative col-start-1 row-start-1 flex aspect-3/2 w-full flex-col items-center ${layout} self-stretch rounded-xl border border-white/30 bg-white/15 backdrop-blur-sm ${className ?? ''}`}
            style={{
              backfaceVisibility: 'hidden',
              transform: 'rotateY(-180deg)',
            }}
            inert={!isFlipped}
          >
            {backChildren}
            {progress && (
              <span className="absolute bottom-3 right-4 text-xs text-white/50">
                {progress}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div
          data-card-face
          className={`relative flex aspect-3/2 w-full flex-col items-center ${layout} rounded-xl border border-white/30 bg-white/10 backdrop-blur-sm ${className ?? ''}`}
        >
          {children}
          {progress && (
            <span className="absolute bottom-3 right-4 text-xs text-white/50">
              {progress}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
