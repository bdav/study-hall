import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from 'api/app';
import { Link, useLocation, useParams } from 'react-router-dom';
import { countOf, formatDueTime } from '@/lib/format';
import { steadyContent } from '@/lib/steady';
import { trpc } from '@/lib/trpc';
import { useSwipe } from '@/hooks/useSwipe';
import { useKeyboardRoom } from '@/hooks/useKeyboardRoom';
import { lineUpAsViewportSettles } from '@/lib/viewportSettle';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cardsCount, toFlashcard, type Flashcard } from '@/lib/cards';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { CardStack } from '@/components/CardStack';
import { CenteredPage } from '@/components/CenteredPage';
import { StudySkeleton } from '@/components/PageSkeleton';
import { useStudySession } from '@/hooks/useStudySession';
import { useStoredChoice } from '@/hooks/useStoredChoice';
import {
  isFocusWithin,
  isNothingFocused,
  useActiveElement,
} from '@/hooks/useActiveElement';
import {
  ENTER_GLOW,
  KEYBOARD_ENTER_GLOW,
  KEYBOARD_ENTER_GLOW_BORDER,
} from '@/lib/enterGlow';
import { SessionPicker } from '@/components/SessionPicker';
import {
  STUDY_MODES,
  type SessionType,
  type StudyMode,
} from '@/lib/sessionChoices';
import {
  useSlideAnimation,
  type CardSnapshot,
} from '@/hooks/useSlideAnimation';
import { BackLink } from '@/components/BackLink';
import { DeckHeader } from '@/components/DeckHeader';
import { ReviewDecks } from '@/components/ReviewDecks';
import { useSetDecksTicked } from '@/hooks/useSetDecksTicked';
import { StudyCardEditor } from '@/components/StudyCardEditor';
import { CardAnswersSummary } from '@/components/CardAnswers';
import { NextSteps } from '@/components/NextSteps';
import { afterDeckSession, afterReview } from '@/lib/nextSteps';
import { CardHistory } from '@/components/CardHistory';
import {
  asDirected,
  directionLabels,
  STUDY_DIRECTIONS,
  type StudyDirection,
} from '@/lib/directions';
import { GradeCount, GradeMark } from '@/components/GradeMark';
import { TYPED_ANSWER } from '@/lib/typedAnswer';
import { anchorLift, fitsCard, headerDrop } from '@/lib/cardAnchor';
import { type Failure, type KnownState } from '@/lib/studySession';

const answerInputClasses =
  'h-auto flex-1 rounded-none border-0 border-b-2 border-white/40 bg-transparent py-2 text-center text-3xl font-bold tracking-wide text-white shadow-none focus-visible:ring-0 md:text-3xl placeholder:text-white/30';

// Below md, in a row under the card, since beside it they'd be off screen
const navButtonClasses =
  'h-12 w-12 text-white/50 disabled:opacity-40 focus-visible:border-transparent focus-visible:ring-0 md:absolute md:top-1/2 md:h-16 md:w-16 md:-translate-y-1/2 md:active:translate-y-[-50%]';

/** Holds Previous and Next: a row below md, nothing of its own from md. */
const navRowClasses = 'mt-2 flex justify-between md:contents';

/**
 * What a card fitted above a phone's keyboard leaves room for (#140): the
 * stack's 12px above its face, the answer field's 78px below it, and 8px
 * clear above and below what's visible, with a little to spare.
 */
const ROOM_AROUND_FITTED_CARD = 112;
/** Less room than this, as in a phone held sideways, and the card isn't fitted. */
const MIN_FITTED_CARD_HEIGHT = 120;
/** Whether a key belongs to a dialog or the card's editor, not the page. */
function isInDialog(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest(
      '[role="dialog"], [role="alertdialog"], [data-card-answers], [data-card-editor]',
    ) !== null
  );
}

/**
 * Whether a key is the page's Enter shortcut: not in a dialog or the
 * card's editor, nor on a button or link, which Enter activates instead
 * (#81), nor in the Cram Date, where it would start a session mid-date.
 */
function isPageEnter(e: KeyboardEvent) {
  return (
    e.key === 'Enter' &&
    !isInDialog(e.target) &&
    !(
      e.target instanceof Element &&
      e.target.closest('button, a[href], [role="button"], input[type="date"]')
    )
  );
}

const flipButtonClasses =
  'touch-target absolute right-3 top-3 rounded p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white/80';

// The main text's class on both faces, which the card's anchor holds at
// one height (#123); CardStack's anchor assumes its text-3xl, from which a
// long front or answer steps down to fit (#142, #149). A long word breaks
// rather than running past the card
const cardTextClasses =
  'text-center text-3xl font-bold uppercase tracking-wide text-white break-words';

// The space kept clear above the main text, and above what was asked when
// it hangs there, so neither crowds the card's top edge or its buttons
const CARD_TOP_CLEARANCE = 28;
const ASKED_GAP = 8;
// And below Today's Review's deck name and Direction Label (#151)
const HEADER_GAP = 8;

/**
 * A face's main text on the card's anchor line (#123): its middle, not just
 * its first line, so text of several lines grows up and down evenly, as
 * far as the room above it allows, beyond which the card grows downward.
 * On the back, what was asked hangs just above it, taking no space.
 */
function CardAnchor({
  asked,
  text,
  fitRoom,
}: {
  asked?: string;
  text: string;
  /**
   * Fitted above a phone's keyboard (#140), the most height its card may
   * take: the text steps down a size at a time until it fits (`fitText`).
   * Otherwise it steps down until the card keeps its 3:2 shape with what's
   * below the text, as the back's grade, actions and notes are (`fitShape`,
   * #142, #149).
   */
  fitRoom?: number;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const askedRef = useRef<HTMLParagraphElement>(null);

  // Measured, as only the rendered text knows how many lines it takes
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const textEl = textRef.current;
    const face = anchor?.closest<HTMLElement>('[data-card-face]');
    if (!anchor || !textEl || !face) return;
    // What the face holds: the anchor alone on the front, and on the back
    // the answer's anchor with its grade, actions and notes below it
    const content =
      anchor.parentElement && anchor.parentElement !== face
        ? anchor.parentElement
        : anchor;
    // Today's Review's deck name and Direction Label over the card's top
    const header = face
      .closest('[data-study-card]')
      ?.querySelector<HTMLElement>('[data-card-header]');
    function place() {
      if (!anchor || !textEl || !face) return;
      const above = askedRef.current
        ? askedRef.current.offsetHeight + ASKED_GAP
        : 0;
      const liftRoom =
        (parseFloat(getComputedStyle(face).paddingTop) || 0) -
        above -
        CARD_TOP_CLEARANCE;
      // Below a header taller than the band kept clear, from rects, as the
      // header isn't in the face; the slide and the flip at rest move
      // neither up nor down
      const drop = headerDrop({
        headerBottom: header
          ? header.getBoundingClientRect().bottom -
            face.getBoundingClientRect().top
          : null,
        clearance: CARD_TOP_CLEARANCE,
        gap: HEADER_GAP,
        liftRoom,
      });
      // Its size first, as the lift is measured from it
      if (fitRoom !== undefined) {
        fitText(textEl, face, fitRoom, drop);
      } else {
        clearFit(textEl, face);
        // From layout offsets, both from the face, so neither the anchor's
        // lift nor the card's flip changes it; the back's content stays
        // unpositioned, as it would otherwise be the anchor's offsetParent
        const below =
          content.offsetTop +
          content.offsetHeight -
          (anchor.offsetTop + anchor.offsetHeight);
        fitShape(textEl, face, {
          liftRoom,
          lineHeight: anchorLineHeight(),
          below,
          drop,
        });
      }
      // The anchor's line, whose middle the anchor line passes through, so
      // text stepped down a size has its middle there too. Fitted above
      // the keyboard, the card centres its text instead
      const lineHeight =
        fitRoom === undefined
          ? anchorLineHeight()
          : parseFloat(getComputedStyle(textEl).lineHeight);
      const lift = anchorLift({
        textHeight: textEl.offsetHeight,
        lineHeight,
        room: liftRoom,
      });
      anchor.style.marginTop = `${drop - lift}px`;
    }
    place();
    // What fitting set comes off the face and text as it lets go of them:
    // graded, the card's face is reused for the grid holding both faces,
    // which kept a fitted face's cap and drew a taller back over what's
    // below (#148)
    if (typeof ResizeObserver === 'undefined') {
      return () => clearFit(textEl, face);
    }
    // The content too, as what's below the answer changes as it's acted on,
    // Mark known's row becoming "Marked known" or retiring's question
    const observer = new ResizeObserver(place);
    observer.observe(textEl);
    observer.observe(face);
    observer.observe(content);
    if (header) observer.observe(header);
    return () => {
      observer.disconnect();
      clearFit(textEl, face);
    };
  }, [fitRoom]);

  return (
    <div ref={anchorRef} data-card-anchor className="relative w-full">
      {asked !== undefined && (
        <p
          ref={askedRef}
          data-card-part="asked"
          // Two lines at most, so a long front stays inside the card
          title={asked}
          className="absolute inset-x-0 bottom-full mb-2 line-clamp-2 text-sm uppercase tracking-wide text-white/50"
        >
          {asked}
        </p>
      )}
      <p ref={textRef} data-card-part="text" className={cardTextClasses}>
        {text}
      </p>
    </div>
  );
}

/**
 * The main text's sizes, largest first: text-3xl, `cardTextClasses`' own,
 * down to text-base.
 */
const FITTED_TEXT_SIZES = [
  ['1.875rem', '2.25rem'],
  ['1.5rem', '2rem'],
  ['1.25rem', '1.75rem'],
  ['1.125rem', '1.75rem'],
  ['1rem', '1.5rem'],
] as const;
const [[CLASS_FONT_SIZE, CLASS_LINE_HEIGHT]] = FITTED_TEXT_SIZES;

/** text-3xl's line, which CardStack's anchor is placed for, in pixels. */
function anchorLineHeight() {
  const rem =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return parseFloat(CLASS_LINE_HEIGHT) * rem;
}

/** A face's border and padding above and below what it holds, in pixels. */
function faceInsets(face: HTMLElement) {
  const box = getComputedStyle(face);
  const px = (size: string) => parseFloat(size) || 0;
  return {
    top: px(box.borderTopWidth) + px(box.paddingTop),
    bottom: px(box.paddingBottom) + px(box.borderBottomWidth),
  };
}

/**
 * Steps the main text down a size at a time, from the largest each time,
 * as the room or the text may have changed, until `fits`: the font size
 * it fits at, or none, left at the smallest.
 */
function stepTextDown(textEl: HTMLElement, fits: () => boolean) {
  for (const [fontSize, lineHeight] of FITTED_TEXT_SIZES) {
    textEl.style.fontSize = fontSize;
    textEl.style.lineHeight = lineHeight;
    if (fits()) return fontSize;
  }
  return null;
}

/** Takes off what fitting a face set: its cap and its text's size. */
function clearFit(textEl: HTMLElement, face: HTMLElement) {
  for (const style of [textEl.style, face.style]) {
    style.removeProperty('font-size');
    style.removeProperty('line-height');
    style.removeProperty('max-height');
  }
}

/**
 * Caps a fitted card's face to `room` and steps its main text down until
 * it fits inside the face's padding, lowered by `drop` below a header. At
 * the smallest, a face that still can't hold it grows rather than let it
 * spill.
 */
function fitText(
  textEl: HTMLElement,
  face: HTMLElement,
  room: number,
  drop: number,
) {
  face.style.maxHeight = `${room}px`;
  const { top, bottom } = faceInsets(face);
  if (
    !stepTextDown(
      textEl,
      () => textEl.offsetHeight <= room - top - drop - bottom,
    )
  ) {
    face.style.removeProperty('max-height');
  }
}

/**
 * Steps a face's main text down until, lifted onto the anchor line, or
 * lowered by `drop` below a header (#151), it and the `below` that follows
 * it end inside the face's 3:2 shape, its height from its width, as a face
 * that has grown is taller (#142, #149). Text that fits at text-3xl keeps
 * the class's own size; at the smallest, a face that still can't hold it
 * grows. A face not laid out, with no width, is left alone.
 */
function fitShape(
  textEl: HTMLElement,
  face: HTMLElement,
  {
    liftRoom,
    lineHeight,
    below,
    drop,
  }: { liftRoom: number; lineHeight: number; below: number; drop: number },
) {
  const width = face.offsetWidth;
  if (!width) return;
  const insets = faceInsets(face);
  const shape = {
    ...insets,
    top: insets.top + drop,
    height: (width * 2) / 3,
    liftRoom,
    lineHeight,
    below,
  };
  const fitAt = stepTextDown(textEl, () =>
    fitsCard({ ...shape, textHeight: textEl.offsetHeight }),
  );
  if (fitAt === CLASS_FONT_SIZE) {
    textEl.style.removeProperty('font-size');
    textEl.style.removeProperty('line-height');
  }
}

function CardFront({
  text,
  onFlip,
  fitRoom,
}: {
  text: string;
  onFlip?: () => void;
  fitRoom?: number;
}) {
  return (
    <>
      <CardAnchor text={text} fitRoom={fitRoom} />
      {onFlip && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onFlip();
          }}
          className={flipButtonClasses}
          title="Flip to back"
          aria-label="Flip to back"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      )}
    </>
  );
}

function CardBack({
  card,
  result,
  editedAfterAnswer = false,
  onFlip,
  onAcceptAnswer,
  isAcceptingAnswer = false,
  onMarkKnown,
  knownState,
  retiring,
}: {
  card: CardSnapshot['card'];
  result: NonNullable<CardSnapshot['result']>;
  /** The card was edited after this answer, so the grade is for the old card. */
  editedAfterAnswer?: boolean;
  onFlip?: () => void;
  /** "My answer was correct", for the card in play or one reviewed. */
  onAcceptAnswer?: () => void;
  isAcceptingAnswer?: boolean;
  /** Marks the card known (ADR-0009). */
  onMarkKnown?: () => void;
  /** Once marked known: whether that changed it, or it was known already. */
  knownState?: KnownState;
  /** "Retire this card?", which the app suggests (#86), and where it's at. */
  retiring?: RetireOffer;
}) {
  // A typed answer graded MISSED, still graded against the card as it is
  const canAccept =
    onAcceptAnswer &&
    result.recallGrade === 'MISSED' &&
    result.userAnswer !== null &&
    !editedAfterAnswer;

  // The Canonical Answer the answer matched, one of the card's as asked:
  // not an answer accepted as another card's front in Reverse (#96), nor
  // one the card no longer has since an edit. A miss shows the primary
  const matched = card.answers.find(
    (answer) => answer.text === result.matchedAnswer,
  );
  const shownAnswer = matched?.text ?? card.canonicalAnswer;
  const matchedNonPrimary = shownAnswer !== card.canonicalAnswer;

  const hasNotes =
    matchedNonPrimary ||
    !!result.matchedVariant ||
    result.accentMismatch ||
    editedAfterAnswer;

  return (
    <div className="w-full text-center text-white" data-testid="correct-answer">
      {/* What was asked hangs above the answer, so it never moves it. The
          answer the learner matched, so the card shows what they gave (#150) */}
      <CardAnchor asked={card.front} text={shownAnswer} />
      {/* A row as tall as its mark, with no line box's gap below it, and
          the gaps around the action row small, so a short answer's back
          keeps its 3:2 shape on a 320px phone (#149) */}
      <p
        data-card-part="grade"
        className="mt-2 flex justify-center text-sm"
        data-testid="result"
      >
        <GradeMark grade={result.recallGrade} />
      </p>
      {retiring?.stage === 'confirming' ? (
        // The question takes the action row's place, below the answer
        <div
          data-card-part="actions"
          className="mt-2 flex flex-col items-center gap-2 text-sm text-white/70"
          onKeyDown={(e) => {
            if (e.key === 'Escape') retiring.keep();
          }}
        >
          <p>It won't come up again until you unretire it.</p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              // Enter now retires it
              autoFocus
              onClick={(e) => {
                e.stopPropagation();
                retiring.confirm();
              }}
              className="bg-white/20 text-white hover:bg-white/30"
            >
              Retire
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                retiring.keep();
              }}
              className="text-white/70 hover:bg-white/10 hover:text-white"
            >
              Keep
            </Button>
          </div>
        </div>
      ) : (
        (canAccept || knownState || onMarkKnown || retiring) && (
          // Into the card's side padding, CardStack's anchored p-8, leaving
          // 8px of it, so "My answer was correct" and Mark known share one
          // row on a 320px phone (#149)
          <div
            data-card-part="actions"
            className="-mx-6 mt-2 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-white/70 pointer-coarse:gap-y-5"
          >
            {canAccept && (
              <button
                type="button"
                disabled={isAcceptingAnswer}
                onClick={(e) => {
                  e.stopPropagation();
                  onAcceptAnswer();
                }}
                className="touch-target underline hover:text-white disabled:opacity-50"
              >
                My answer was correct
              </button>
            )}
            {retiring?.stage === 'retired' && (
              <>
                <span>Retired</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    retiring.undo();
                  }}
                  className="touch-target underline hover:text-white"
                >
                  Undo
                </button>
              </>
            )}
            {retiring?.stage === 'offered' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  retiring.ask();
                }}
                className="touch-target underline hover:text-white"
              >
                Retire this card?
              </button>
            )}
            {knownState ? (
              <span>
                {knownState === 'marked' ? 'Marked known' : 'Already known'}
              </span>
            ) : (
              onMarkKnown && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMarkKnown();
                  }}
                  className="touch-target underline hover:text-white"
                >
                  Mark known
                </button>
              )
            )}
          </div>
        )
      )}
      {hasNotes && (
        <div data-card-part="notes" className="text-sm text-white/70">
          {matchedNonPrimary && (
            <p className="mt-2" data-testid="answer-note">
              Matched “{shownAnswer}”, one of the card’s answers.
            </p>
          )}
          {result.matchedVariant && (
            <p className="mt-2" data-testid="variant-note">
              Matched the accepted variant “{result.matchedVariant}”.
            </p>
          )}
          {result.accentMismatch && (
            <p className="mt-2" data-testid="accent-note">
              {result.matchedVariant
                ? 'Check the accents in that variant.'
                : 'Check the accents in the answer above.'}
            </p>
          )}
          {editedAfterAnswer && (
            <p className="mt-2">
              Graded before you edited this card. It doesn't count toward the
              card's progress.
            </p>
          )}
        </div>
      )}
      {onFlip && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onFlip();
          }}
          className={flipButtonClasses}
          title="Flip to front"
          aria-label="Flip to front"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/**
 * "Retire this card?" on a card the app suggests retiring (#86): offered,
 * asking in place, or retired, with Undo.
 */
type RetireOffer = {
  stage: 'offered' | 'confirming' | 'retired';
  ask: () => void;
  confirm: () => void;
  keep: () => void;
  undo: () => void;
};

function cardCount(count: number) {
  return `${count} ${count === 1 ? 'card' : 'cards'}`;
}

/**
 * The title card's count: before a session, how many cards one would hold
 * and how many the deck has, or that nothing is due and when the next card
 * is; during a session, its size.
 */
function TitleCardDetails({
  scope,
  noun,
  sessionSize,
  preview,
  resumable,
  studyMode,
  retiredCount,
}: {
  /**
   * What the session draws on, after its count: "38 in deck", or Today's
   * Review's "from 4 decks"; none when there's nothing to say.
   */
  scope: string | null;
  /** What a session is called on the page: a deck's, or a review (#116). */
  noun: 'session' | 'review';
  sessionSize: number | null;
  preview: { sessionSize: number; nextDueAt: string | null } | undefined;
  /**
   * An unfinished session, which starting resumes (#10), and on a
   * Reversible Deck the Direction Label of the direction it's in.
   */
  resumable: {
    answered: number;
    size: number;
    directionLabel?: string;
  } | null;
  /** Drill Weakest has nothing to drill, rather than nothing due (#9). */
  studyMode: StudyMode;
  /** The deck's retired cards, which Review retired quizzes, due or not (#86). */
  retiredCount: number;
}) {
  const className = 'mt-4 text-sm text-white/50';
  const isDrill = studyMode === 'DRILL_WEAKEST';
  if (sessionSize !== null) {
    return <p className={className}>{cardCount(sessionSize)}</p>;
  }
  if (resumable) {
    return (
      <>
        <p className="mt-4 text-base text-white/80">Resume {noun}?</p>
        <p className="mt-1 text-sm text-white/50">
          {resumable.answered} of {resumable.size} answered
          {resumable.directionLabel && ` · ${resumable.directionLabel}`}
        </p>
      </>
    );
  }
  if (studyMode === 'REVIEW_RETIRED') {
    // The retired cards, due or not: all of them, or a session's sample
    const size = preview?.sessionSize ?? retiredCount;
    const retired = retiredCount === 1 ? 'retired card' : 'retired cards';
    return (
      <p className={className}>
        {size < retiredCount
          ? `${size} of ${retiredCount} ${retired}`
          : `${retiredCount} ${retired}`}
      </p>
    );
  }
  const withScope = (line: string) => (scope ? `${line} · ${scope}` : line);
  if (!preview) return scope && <p className={className}>{scope}</p>;
  if (preview.sessionSize > 0) {
    return (
      <p className={className}>
        {withScope(`${preview.sessionSize} to study`)}
      </p>
    );
  }
  return (
    <>
      <p className={className}>
        {withScope(isDrill ? 'Nothing to drill' : 'Nothing due')}
      </p>
      {!isDrill && preview.nextDueAt && (
        <p className="mt-1 text-xs text-white/40">
          Next card due {formatDueTime(preview.nextDueAt)}
        </p>
      )}
    </>
  );
}

/**
 * Where the study screen's card sits: at the top of its column, at the same
 * height on every screen, whatever is shown with it below, so nothing shown
 * moves it (#122). From md up it sits a tenth of the window's height lower,
 * at most 7rem, so it isn't crowded against the header.
 */
function StudyStage({ children }: { children: ReactNode }) {
  return (
    <div
      data-study-stage
      className="mt-6 flex w-full flex-1 flex-col items-center md:pt-[min(10vh,7rem)]"
    >
      {children}
    </div>
  );
}

/**
 * After a Review retired session (#86), the cards missed at first, each
 * ticked to start, and Unretire for those still ticked: back to review,
 * due straight away. Once done, how many were unretired.
 */
function UnretireMissed({
  cards,
  unretired,
  isPending,
  onUnretire,
}: {
  cards: Flashcard[];
  unretired: string[];
  isPending: boolean;
  onUnretire: (cardIds: string[]) => void;
}) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const headingId = useId();
  if (unretired.length > 0) {
    return (
      <p className="mt-4 text-sm text-white/70">
        Unretired {cardsCount(unretired.length)}
      </p>
    );
  }
  const chosen = cards.filter((card) => !unticked.has(card.id));
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="mt-4 w-full max-w-md text-sm text-white/80"
    >
      <p id={headingId} className="text-center font-medium text-white">
        Unretire missed cards?
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {cards.map((card) => (
          <li key={card.id}>
            <label className="flex cursor-pointer items-center gap-2 pointer-coarse:min-h-touch">
              <input
                type="checkbox"
                className="size-4 accent-white"
                checked={!unticked.has(card.id)}
                onChange={(e) => {
                  const next = new Set(unticked);
                  if (e.target.checked) next.delete(card.id);
                  else next.add(card.id);
                  setUnticked(next);
                }}
              />
              {card.front}
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 text-center">
        <Button
          type="button"
          size="sm"
          disabled={chosen.length === 0 || isPending}
          onClick={() => onUnretire(chosen.map((card) => card.id))}
          className="bg-white/20 text-white hover:bg-white/30"
        >
          Unretire {cardsCount(chosen.length)}
        </Button>
      </div>
    </div>
  );
}

const failureMessages: Record<Failure, string> = {
  start: 'Failed to start study session. Please try again.',
  answer: 'Failed to submit answer. Please try again.',
  finish: 'Failed to finish study session. Please try again.',
  accept: "Couldn't accept your answer. Please try again.",
  retire: "Couldn't retire the card. Please try again.",
  unretire: "Couldn't unretire the cards. Please try again.",
};

/**
 * Beside Start: the unfinished sessions starting would end, as they share
 * a deck with the one starting (#137), their answers kept.
 */
function WouldEnd({
  sessions,
}: {
  sessions: inferRouterOutputs<AppRouter>['study']['reviewPreview']['wouldEnd'];
}) {
  if (sessions.length === 0) return null;
  const named = sessions.map((session) =>
    session.kind === 'TODAYS_REVIEW'
      ? "your unfinished Today's Review"
      : `your unfinished session on ${session.deckName}`,
  );
  const ended = new Intl.ListFormat('en', { type: 'conjunction' }).format(
    named,
  );
  return (
    <p role="status" className="mt-4 text-center text-sm text-amber-100">
      Starting ends {ended}, keeping {sessions.length > 1 ? 'their' : 'its'}{' '}
      answers.
    </p>
  );
}

/** Today's Review's header, leading back to Home, where it's started. */
function ReviewHeader() {
  return (
    <div className="w-full max-w-4xl">
      <BackLink to="/">Home</BackLink>
      <h1 className="text-3xl font-bold break-words text-white pointer-coarse:mt-2.5">
        Today's Review
      </h1>
    </div>
  );
}

/**
 * The study screen: a deck's own Study Sessions at `/decks/:deckId`, or,
 * with `review`, Today's Review at `/review`, across the decks ticked for
 * it (#116), each card from its own deck. Each deck's study screen starts
 * afresh, as Next deck leads from one deck's summary to another's title
 * card (#118).
 */
export default function StudyPage({ review = false }: { review?: boolean }) {
  const { deckId } = useParams<{ deckId: string }>();
  return <StudyScreen key={deckId} review={review} deckId={deckId} />;
}

function StudyScreen({
  review,
  deckId,
}: {
  review: boolean;
  deckId: string | undefined;
}) {
  // Where the deck was reached from, which its links within it carry
  const location = useLocation();
  const yourAnswerId = useId();
  const answerChoiceId = useId();

  // How to study: Quick, Standard or Deep (#8), Standard each time the page
  // opens, and Study, Drill Weakest or Cram (#9), remembered by the browser
  const [sessionType, setSessionType] = useState<SessionType>('STANDARD');
  const [chosenMode, setStudyMode] = useStoredChoice(
    'study-hall:study-mode',
    STUDY_MODES.map((mode) => mode.value),
    'STUDY',
  );
  // On a Reversible Deck, which way to study, remembered by the browser for
  // each deck; Forward on a deck studied one way (ADR-0011)
  const [chosenDirection, setDirection] = useStoredChoice<StudyDirection>(
    `study-hall:direction:${deckId}`,
    STUDY_DIRECTIONS,
    'FORWARD',
  );
  const deckQuery = trpc.deck.getById.useQuery(
    { id: deckId ?? '' },
    { enabled: !review && !!deckId },
  );
  const setDecksTicked = useSetDecksTicked();
  const deck = deckQuery.data;
  const isReversible = !!deck?.reversible;
  const labels = deck && isReversible ? directionLabels(deck) : undefined;
  const direction = isReversible ? chosenDirection : 'FORWARD';
  const cards = useMemo(() => deck?.cards.map(toFlashcard) ?? [], [deck]);

  // Review retired only on a deck with retired cards, Study otherwise, as
  // the mode remembered may have been chosen on another deck (#86)
  const offersReviewRetired = !review && (deck?.retiredCount ?? 0) > 0;
  const studyMode =
    chosenMode === 'REVIEW_RETIRED' &&
    (review || (deck && !offersReviewRetired))
      ? 'STUDY'
      : chosenMode;
  const {
    view,
    act,
    preview,
    isPreviewKept,
    resumable,
    deckOf,
    isAcceptingAnswer,
    isUnretiring,
    cramDateFailed,
  } = useStudySession(
    review ? { kind: 'review' } : { kind: 'deck', deckId },
    { sessionType, studyMode, direction },
    { ticking: setDecksTicked.isPending },
  );
  const noun = review ? 'review' : 'session';
  const { screen } = view;
  // Today: Today's Review's decks, to tick, and once a session ends its
  // next steps (#118)
  const todayQuery = trpc.today.get.useQuery(undefined, {
    enabled: review || screen.kind === 'summary',
  });
  const cardScreen = screen.kind === 'card' ? screen : null;
  const isAtTitle = screen.kind === 'title';
  // Before a session, rather than gone back to the title card within one
  const isIdle = isAtTitle && screen.sessionSize === null;
  const isAnswering = cardScreen?.stage === 'answering';
  const isGraded = cardScreen?.stage === 'graded';
  const isReviewing = cardScreen?.stage === 'reviewing';
  const titleQueueLength = isAtTitle
    ? (screen.sessionSize ?? preview?.sessionSize ?? cards.length)
    : 0;
  // The mode the preview is for, which a kept one isn't yet the one chosen
  const [previewMode, setPreviewMode] = useState(studyMode);
  if (!isPreviewKept && previewMode !== studyMode) setPreviewMode(studyMode);
  const titleDetails = (
    <div {...steadyContent(isPreviewKept)}>
      <TitleCardDetails
        scope={
          review
            ? preview && 'deckCount' in preview && preview.deckCount > 0
              ? `from ${countOf(preview.deckCount, 'deck')}`
              : null
            : `${cards.length} in deck`
        }
        noun={noun}
        sessionSize={isAtTitle ? screen.sessionSize : null}
        preview={preview}
        resumable={
          isIdle && resumable
            ? {
                ...resumable,
                directionLabel: labels?.[resumable.direction],
              }
            : null
        }
        studyMode={previewMode}
        retiredCount={deck?.retiredCount ?? 0}
      />
    </div>
  );

  const studiedItem = cardScreen?.item;
  const itemDirection = studiedItem?.direction ?? direction;
  // In Today's Review, the deck the card on screen comes from, and the
  // labels its directions go by
  const itemDeck = review && studiedItem ? deckOf(studiedItem.deckId) : null;
  const itemLabels = review ? (itemDeck?.labels ?? undefined) : labels;
  const cardHeader =
    itemDeck && studiedItem
      ? {
          deckName: itemDeck.name,
          label: itemDeck.labels?.[studiedItem.direction] ?? null,
        }
      : null;
  // The card on screen as it's asked in its item's direction: in Reverse,
  // its primary answer asking for its front (ADR-0011). Edits go to the card
  // itself
  const displayCard =
    studiedItem && asDirected(studiedItem.card, studiedItem.direction);
  // Whether the card on screen is known already in its direction, when Mark
  // known would do nothing (ADR-0009); the same query as its history below
  // it
  const displayProgress = trpc.card.history.useQuery(
    { cardId: displayCard?.id ?? '', direction: itemDirection },
    { enabled: !!displayCard, gcTime: 0 },
  ).data?.progress;
  const canMarkDisplayKnown = !!displayProgress && !displayProgress.isKnown;
  const displayResult = cardScreen?.answer ?? null;
  const isFlipped = cardScreen?.flipped ?? false;
  const progress = cardScreen?.progress;
  const remainingCount = cardScreen?.remaining ?? 0;
  const error = view.failure && failureMessages[view.failure];

  const {
    slideKey,
    slideDirection,
    lastNavDirection,
    exitingCard,
    handleSlideEnd,
    slideTo,
    slideToNext,
    slideToPrev,
  } = useSlideAnimation(
    {
      card: displayCard ?? null,
      header: cardHeader,
      result: displayResult,
      isFlipped,
      queueLength: remainingCount,
      progress,
    },
    act.next,
    act.back,
  );

  const isEditing = !!displayCard && !!cardScreen?.editing;

  // While the card waits for its answer with a phone's keyboard open, it
  // and the answer field fit in what's visible above the keyboard, the card
  // at the top of it, and Previous and Next, which can't be pressed then,
  // make way (#140); swiping still goes back
  const keyboardRoom = useKeyboardRoom();
  // A phone's width, below sm, not a tablet's
  const isPhone = !useMediaQuery('(min-width: 40rem)');
  const roomForCard =
    keyboardRoom === null ? null : keyboardRoom - ROOM_AROUND_FITTED_CARD;
  const fitRoom =
    isAnswering &&
    !isEditing &&
    isPhone &&
    roomForCard !== null &&
    roomForCard >= MIN_FITTED_CARD_HEIGHT
      ? roomForCard
      : undefined;
  // Room below the page as tall as the keyboard, so it can scroll the
  // fitted card to the top of what's visible. It stays once the keyboard
  // closes, while cards are on screen, as the page would otherwise be too
  // short to stay scrolled and drop back to the header with each answer
  const keyboardSpace =
    fitRoom !== undefined && keyboardRoom !== null
      ? document.documentElement.clientHeight - keyboardRoom
      : null;
  const [keptKeyboardSpace, setKeptKeyboardSpace] = useState<number | null>(
    null,
  );
  if (keyboardSpace !== null && keyboardSpace !== keptKeyboardSpace) {
    setKeptKeyboardSpace(keyboardSpace);
  } else if (!displayCard && keptKeyboardSpace !== null) {
    setKeptKeyboardSpace(null);
  }
  const cardAreaRef = useRef<HTMLDivElement>(null);
  // Scrolls the card's top to just below the top of what's visible, its
  // scroll margin (scroll-mt-2) clear of it. The browser places it, as only
  // it knows where what's visible starts: iOS 26's Safari measures an
  // element's rect from there, not the layout viewport, and reports its
  // visual viewport out of date while its keyboard moves (#140)
  const alignCard = useCallback(() => {
    cardAreaRef.current?.scrollIntoView({ block: 'start' });
  }, []);
  // As the keyboard opens, not as the room left changes with Safari's
  // toolbar while the page is dragged; and as a card is graded with the
  // keyboard kept open (#143), when it grows back to its own shape
  const isFitted = fitRoom !== undefined;
  const keepsCardInPlace =
    keptKeyboardSpace !== null && !!displayCard && !isEditing;
  const isKeyboardOpen = keyboardRoom !== null;
  const isGradedWithKeyboardOpen =
    isGraded && isKeyboardOpen && keepsCardInPlace;
  useLayoutEffect(() => {
    if (isFitted || isGradedWithKeyboardOpen) alignCard();
  }, [isFitted, isGradedWithKeyboardOpen, alignCard]);
  // Safari goes on scrolling the page for a moment as its keyboard opens
  // or closes, as an answer takes the keyboard it holds open, and as the
  // answer is tapped with it open, scrolling the field into view, so once
  // it stops the card is lined up again, the graded one too, keeping it in
  // place from card to card. Past that, or once the learner drags the
  // page, their own scrolling is left alone
  const [answerFocuses, setAnswerFocuses] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!keepsCardInPlace || !viewport) return;
    return lineUpAsViewportSettles(viewport, alignCard);
  }, [keepsCardInPlace, isKeyboardOpen, isAnswering, answerFocuses, alignCard]);
  // An answered card keeps the side it shows; an unanswered one has no back
  // outside edit mode
  const editorShowsBack = displayResult
    ? isFlipped
    : !!cardScreen?.editing?.showsBack;

  // While a card slides in it's drawn in the slide, then again once it
  // settles, so an editor opened mid-slide would lose its edits
  const canEdit = !exitingCard;

  function startEditing(onBack = false) {
    if (canEdit) act.edit(onBack);
  }

  const forwardButtonRef = useRef<HTMLButtonElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const nextId = useId();
  const previousId = useId();
  const startAnotherId = useId();
  const answerId = useId();

  /**
   * Moves focus to where Enter should go next, for when the control that
   * had it goes: Previous on a card reviewed after going back, otherwise
   * Next. By id, as it's passed to the card while rendering it.
   */
  function focusNavigation() {
    const goingBack = lastNavDirection === 'back' && !isAtTitle;
    document.getElementById(goingBack ? previousId : nextId)?.focus();
  }

  // On a card with several answers "My answer was correct" first asks which
  // one the answer is another way of saying
  const acceptDisplayedAnswer =
    displayResult && displayCard
      ? () => {
          act.accept(displayResult.attemptId);
          // Its button goes once accepted
          if (!cardScreen?.asksWhichAnswer) focusNavigation();
        }
      : undefined;
  const isChoosingAnswer = !!cardScreen?.choosingAnswer;

  // "Retire this card?", suggested by the app, the card's history says, and
  // confirmed in place (#86); once retired, Undo unretires it
  const retireOffer: RetireOffer | undefined =
    cardScreen &&
    (cardScreen.retired ||
      cardScreen.confirmingRetire ||
      displayProgress?.canRetire)
      ? {
          stage: cardScreen.retired
            ? 'retired'
            : cardScreen.confirmingRetire
              ? 'confirming'
              : 'offered',
          ask: act.askRetire,
          confirm: () => {
            act.retire();
            // The question goes once answered
            focusNavigation();
          },
          keep: () => {
            act.keep();
            focusNavigation();
          },
          undo: () => {
            act.undoRetire();
            focusNavigation();
          },
        }
      : undefined;

  // Next and Previous, as buttons and as swipes across the card. A session
  // that's complete has only Previous
  const { canStart, canGoForward } = view;
  const canGoPrevious = view.canGoBack;

  // Focus goes to the control Enter should press next (#94) once the deck
  // has loaded, a slide ends, an answer is graded or edit mode ends:
  // Previous after going back, otherwise Next. Answering, the answer has it,
  // and once the session is over, Start another session
  const isDeckLoaded = review ? !!todayQuery.data : !!deck;
  const isOver = screen.kind === 'summary';

  // On a touch screen iOS opens the keyboard only for focus given during a
  // tap, and a session's first card comes once the server answers, so
  // Start focuses a stand-in field as it's tapped, opening the keyboard,
  // and the first card's answer takes it over (#140). Nothing to answer
  // once the start is done, as when nothing is due, and the keyboard goes
  const isTouchScreen = useMediaQuery('(pointer: coarse)');
  const keyboardHoldRef = useRef<HTMLInputElement>(null);
  const holdsKeyboard = () =>
    !!keyboardHoldRef.current &&
    document.activeElement === keyboardHoldRef.current;
  // On a phone the keyboard stays open from card to card (#143), as each
  // time it opens Safari moves its view while it animates in, showing
  // what's above the card. Submitting an answer hands it to the stand-in,
  // whose return presses Next once the answer is graded, and the next
  // card's answer takes it over. Taps on the submit arrow, "I don't know"
  // and Next leave focus where it is. On a tablet, from sm, focus moves as
  // with a mouse
  const keepsKeyboardOpen = isTouchScreen && isPhone;
  /**
   * As an answer is submitted, from its return or a tap, before the field
   * goes once graded: focus would then fall to the page, closing the
   * keyboard. Not as the field goes, as StrictMode detaches a new field's
   * ref once more after it takes focus, which a phone showed.
   */
  function handKeyboardToHold() {
    if (keepsKeyboardOpen && document.activeElement?.id === answerId) {
      keyboardHoldRef.current?.focus({ preventScroll: true });
    }
  }
  /**
   * Each card's answer takes focus as it comes, as autofocus would, and on
   * a phone without scrolling to it: Safari scrolled the field into view
   * above the keyboard as it took over, mid-slide while the outgoing card
   * still sat above it, past where it lands, and the line-up then snapped
   * the card back (#159). With a mouse, a field below the fold is still
   * brought into view. Stable, so it focuses once as the field comes, not
   * again with every render.
   */
  const focusAnswerInPlace = useCallback(
    (field: HTMLInputElement | null) => {
      field?.focus({ preventScroll: keepsKeyboardOpen });
    },
    [keepsKeyboardOpen],
  );
  // An answer refused or not saved stays to be answered again, so it takes
  // the keyboard back
  const answerComesBack = isAnswering && (!!cardScreen.refusal || !!error);
  useEffect(() => {
    if (answerComesBack && holdsKeyboard()) {
      document.getElementById(answerId)?.focus();
    }
  }, [answerComesBack, answerId]);
  /** On a phone, a tap that leaves focus, and the keyboard, where they are. */
  const keepFocusOnTap = keepsKeyboardOpen
    ? (e: React.MouseEvent) => e.preventDefault()
    : undefined;
  const keyboardPressesNext = keepsKeyboardOpen && isGraded && !isEditing;
  const mayHoldKeyboard = view.starting || isAnswering || keyboardPressesNext;
  useEffect(() => {
    if (!mayHoldKeyboard && holdsKeyboard()) {
      keyboardHoldRef.current?.blur();
    }
  }, [mayHoldKeyboard]);

  useEffect(() => {
    if (!isDeckLoaded || exitingCard || isEditing || isAnswering || isOver)
      return;
    // The stand-in keeps the keyboard until the first card's answer has it
    if (holdsKeyboard()) return;
    if (lastNavDirection === 'back' && !isAtTitle) {
      backButtonRef.current?.focus();
    } else {
      forwardButtonRef.current?.focus();
    }
  }, [
    isDeckLoaded,
    exitingCard,
    isEditing,
    lastNavDirection,
    isAtTitle,
    isAnswering,
    isOver,
  ]);

  // Enter with nothing that takes it focused presses Next: on the title
  // card before a session, which starts it, and on a graded card, unless
  // editing (#81)
  const pageEnterPressesNext = canStart || (isGraded && !isEditing);
  useEffect(() => {
    if (!pageEnterPressesNext) return;
    function onKeyDown(e: KeyboardEvent) {
      if (isPageEnter(e)) slideToNext();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pageEnterPressesNext, slideToNext]);

  // The glow says what Enter would press now (#94): the control that has
  // focus, or Next when nothing has and the page's Enter presses it
  const active = useActiveElement();
  // A phone's own return key presses it while the stand-in holds the
  // keyboard on a graded card, so it glows there as the submit arrow does
  const returnPressesNext =
    canGoForward &&
    keyboardPressesNext &&
    isFocusWithin(active, '[data-keyboard-hold]');
  const nextGlows =
    canGoForward &&
    (active?.id === nextId ||
      (isNothingFocused(active) && pageEnterPressesNext));
  const nextGlowClass = returnPressesNext
    ? ENTER_GLOW
    : nextGlows
      ? KEYBOARD_ENTER_GLOW
      : '';
  const previousGlows = canGoPrevious && active?.id === previousId;
  const titleCardGlows = canStart && isFocusWithin(active, '[data-title-card]');
  const submitGlows =
    !!view.answerInput.trim() && isFocusWithin(active, '[data-answer-form]');
  // Next as tapped, swiped or clicked
  function goForward() {
    if (isTouchScreen && isAtTitle && canStart) {
      keyboardHoldRef.current?.focus({ preventScroll: true });
    }
    slideToNext();
  }
  const swipe = useSwipe((direction) => {
    if (isEditing) return;
    if (direction === 'left' && canGoForward) goForward();
    if (direction === 'right' && canGoPrevious) slideToPrev();
  });

  // Once a session is over, back to the title card and its options, where
  // the next one is chosen and started (#93); what was marked known or
  // being accepted in the last session is put away with it
  function startAnother() {
    slideTo('right', act.startAnother);
  }

  const pageQuery = review ? todayQuery : deckQuery;
  if (pageQuery.isLoading) {
    return <StudySkeleton />;
  }

  if (pageQuery.isError || (!review && !deck)) {
    return (
      <CenteredPage centered>
        <p className="text-destructive">
          {review ? "Error loading Today's Review." : 'Error loading deck.'}
        </p>
      </CenteredPage>
    );
  }

  const header = deck ? (
    <DeckHeader
      deckName={deck.name}
      deckId={deckId ?? ''}
      activeTab="study"
      course={deck.course}
    />
  ) : (
    <ReviewHeader />
  );
  const title = deck ? deck.name : "Today's Review";

  // Read only: nothing to study until it's restored (#77)
  if (!review && deck?.archivedAt) {
    return (
      <CenteredPage>
        <DeckHeader
          deckName={deck.name}
          deckId={deckId ?? ''}
          activeTab="study"
          course={deck.course}
          archivedAt={deck.archivedAt}
        />
      </CenteredPage>
    );
  }

  if (!review && cards.length === 0) {
    return (
      <CenteredPage>
        {header}
        <p className="mt-6 text-center text-white/60">
          This deck has no cards.
        </p>
        <Link
          to={`/decks/${deckId}/cards`}
          state={location.state}
          className="touch-target mt-2 text-white/80 underline hover:text-white"
        >
          Add cards
        </Link>
      </CenteredPage>
    );
  }

  if (screen.kind === 'nothing-due') {
    return (
      <CenteredPage>
        {header}
        <StudyStage>
          <div className="w-full max-w-md pt-3">
            <div className="flex aspect-3/2 w-full flex-col items-center justify-center rounded-xl border border-white/30 bg-white/10 p-8 text-center backdrop-blur-sm">
              <p className="text-white/60">
                {review
                  ? 'Nothing is due right now on the decks ticked. Come back later.'
                  : 'Nothing is due right now. Come back later to review this deck.'}
              </p>
            </div>
          </div>
        </StudyStage>
      </CenteredPage>
    );
  }

  if (screen.kind === 'summary') {
    return (
      <CenteredPage>
        {header}
        <StudyStage>
          <div
            className="relative w-full max-w-md pt-3"
            onTouchStart={swipe.onTouchStart}
            onTouchEnd={swipe.onTouchEnd}
          >
            <div className="relative flex aspect-3/2 w-full flex-col items-center justify-center rounded-xl border border-white/30 bg-white/10 p-8 backdrop-blur-sm">
              <h2 className="text-2xl font-bold text-white">
                {review ? 'Review complete!' : 'Session complete!'}
              </h2>
              <p className="mt-2 text-sm text-white/50">
                You answered {screen.answered} of {screen.size} cards.
              </p>
              {/* A column for each grade that came up, best first (#146) */}
              <ul
                aria-label="Grades"
                className="mt-4 flex w-full justify-center gap-2"
              >
                {screen.grades.map(({ grade, count }) => (
                  <GradeCount key={grade} grade={grade} count={count} />
                ))}
              </ul>
            </div>
            <div className={navRowClasses}>
              <Button
                id={previousId}
                onClick={slideToPrev}
                variant="ghost"
                size="icon"
                aria-label="Previous"
                className={`md:-left-20 ${navButtonClasses} ${active?.id === previousId ? KEYBOARD_ENTER_GLOW : ''}`}
              >
                <ChevronLeft className="size-10 md:size-14" />
              </Button>
            </div>
          </div>
          {screen.missedRetired.length > 0 && (
            <UnretireMissed
              cards={screen.missedRetired}
              unretired={screen.unretired}
              isPending={isUnretiring}
              onUnretire={act.unretire}
            />
          )}
          <div className="mt-6">
            <button
              id={startAnotherId}
              autoFocus
              onClick={startAnother}
              className={`touch-target cursor-pointer bg-transparent text-lg font-semibold text-white focus:outline-none ${active?.id === startAnotherId ? KEYBOARD_ENTER_GLOW : ''}`}
            >
              Start another {noun}
            </button>
          </div>
          {todayQuery.data && (
            <NextSteps
              steps={
                review
                  ? afterReview(todayQuery.data)
                  : afterDeckSession(todayQuery.data, deckId ?? '')
              }
              // Apart from Start another's tap area, and each other's
              className="mt-2 flex flex-col items-center gap-2 pointer-coarse:mt-4 pointer-coarse:gap-4"
              linkClassName="touch-target text-white/80 underline hover:text-white focus:outline-none"
              glow
            />
          )}
        </StudyStage>
      </CenteredPage>
    );
  }

  // Helper to render a study card — used for both the active card and the
  // frozen snapshot during slide animations, avoiding JSX duplication.
  const renderStudyCard = ({
    card,
    header,
    result,
    isFlipped: flipped,
    queueLength,
    progress: cardProgress,
    onFlip,
    editedAfterAnswer = false,
    onAcceptAnswer,
    onMarkKnown,
    knownState,
    retiring,
    fitRoom: cardFitRoom,
  }: CardSnapshot & {
    /** Fitted above a phone's keyboard, the most height it may take. */
    fitRoom?: number;
    onFlip?: () => void;
    editedAfterAnswer?: boolean;
    onAcceptAnswer?: () => void;
    onMarkKnown?: () => void;
    knownState?: KnownState;
    retiring?: RetireOffer;
  }) => (
    // Its header goes with it, so a card sliding out keeps its own (#151)
    <div data-study-card className="relative">
      <CardStack
        anchored
        fitted={cardFitRoom !== undefined}
        queueLength={queueLength}
        progress={cardProgress}
        isFlipped={result ? flipped : undefined}
        backChildren={
          result ? (
            <CardBack
              card={card}
              result={result}
              editedAfterAnswer={editedAfterAnswer}
              onFlip={onFlip}
              onAcceptAnswer={onAcceptAnswer}
              isAcceptingAnswer={isAcceptingAnswer}
              onMarkKnown={onMarkKnown}
              knownState={knownState}
              retiring={retiring}
            />
          ) : undefined
        }
      >
        <CardFront
          text={card.front}
          onFlip={result && !flipped ? onFlip : undefined}
          fitRoom={cardFitRoom}
        />
      </CardStack>
      {/* Which deck the card is from, cut to a line, and which way it's
          asked on a Reversible Deck, whole on its own lines, which lower
          the card's text (#151) */}
      {header && (
        <div
          data-card-header
          className="pointer-events-none absolute inset-x-12 top-6 z-10 text-center text-xs text-white/50"
        >
          <p className="truncate">{header.deckName}</p>
          {header.label && <p className="break-words">{header.label}</p>}
        </div>
      )}
    </div>
  );

  // The card on screen: the one in play, or one answered earlier, as asked
  // in its item's direction, and edited as it is
  const renderDisplayCard = (card: Flashcard) =>
    isEditing && studiedItem ? (
      <StudyCardEditor
        deckId={studiedItem.deckId}
        card={studiedItem.card}
        direction={itemDirection}
        labels={itemLabels}
        queueLength={remainingCount}
        progress={progress}
        canMarkKnown={canMarkDisplayKnown}
        isFlipped={editorShowsBack}
        onFlip={act.flip}
        onEdited={act.cardEdited}
        onChanged={act.cardChanged}
        onDeleted={() => act.cardDeleted(card.id)}
        // The card in play is done with, as is its Retry; an answered one
        // stays answered
        onMarkedKnown={() => act.dropUnanswered(card.id)}
        onDone={() => {
          act.stopEditing();
          // An unanswered card goes back to its answer; an answered one's
          // Next is focused once edit mode ends
          if (isAnswering) {
            document.getElementById(answerId)?.focus();
          }
        }}
      />
    ) : (
      renderStudyCard({
        card,
        header: cardHeader,
        result: displayResult,
        isFlipped,
        queueLength: remainingCount,
        progress,
        onFlip: () => {
          act.flip();
          // The front's flip button goes once flipped
          focusNavigation();
        },
        editedAfterAnswer: !!displayResult?.editedAfter,
        onAcceptAnswer: acceptDisplayedAnswer,
        onMarkKnown: canMarkDisplayKnown
          ? () => {
              // Its Retry, if missed, is skipped with it, as the session
              // does
              act.markKnown();
              // Its button goes once it's marked
              focusNavigation();
            }
          : undefined,
        knownState: cardScreen?.known,
        retiring: retireOffer,
        fitRoom,
      })
    );

  return (
    <CenteredPage>
      {header}

      <StudyStage>
        <div
          ref={cardAreaRef}
          data-card-area
          className="relative w-full max-w-md scroll-mt-2"
          onTouchStart={swipe.onTouchStart}
          onTouchEnd={swipe.onTouchEnd}
        >
          {exitingCard && slideDirection ? (
            <div className="overflow-hidden">
              <div className="relative">
                {/* Exiting card — in normal flow (maintains height), slides out */}
                <div
                  className={
                    slideDirection === 'left'
                      ? 'animate-card-out-left'
                      : 'animate-card-out-right'
                  }
                >
                  {renderStudyCard(exitingCard)}
                </div>
                {/* Entering card — absolutely positioned, slides in */}
                {(displayCard || isAtTitle) && (
                  <div
                    className={`absolute inset-0 ${
                      slideDirection === 'left'
                        ? 'animate-card-in-from-right'
                        : 'animate-card-in-from-left'
                    }`}
                    onAnimationEnd={handleSlideEnd}
                  >
                    {displayCard ? (
                      renderDisplayCard(displayCard)
                    ) : (
                      <CardStack queueLength={titleQueueLength}>
                        <p className="text-3xl font-bold text-white">{title}</p>
                        {titleDetails}
                      </CardStack>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : displayCard ? (
            <div key={slideKey}>{renderDisplayCard(displayCard)}</div>
          ) : isAtTitle ? (
            <div key={slideKey} data-title-card>
              <CardStack
                queueLength={titleQueueLength}
                className={
                  canStart
                    ? `cursor-pointer ${titleCardGlows ? KEYBOARD_ENTER_GLOW_BORDER : ''}`
                    : ''
                }
                onClick={canStart ? goForward : undefined}
              >
                <p className="text-3xl font-bold text-white">{title}</p>
                {titleDetails}
              </CardStack>
            </div>
          ) : null}

          {/* Part of the editor, so Enter toggles it rather than moving on */}
          {/* Gone in edit mode, which Cancel or Save ends */}
          {displayCard && !isEditing && (
            <div className="absolute left-3 top-6 z-10" data-card-editor>
              <button
                type="button"
                aria-label="Edit card"
                disabled={!canEdit}
                title="Edit card"
                onClick={() => startEditing()}
                className="touch-target rounded p-1 text-white/40 transition-colors enabled:hover:bg-white/10 enabled:hover:text-white/80"
              >
                <Pencil className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className={navRowClasses} hidden={fitRoom !== undefined}>
            {!isAtTitle && (
              <Button
                ref={backButtonRef}
                id={previousId}
                onClick={slideToPrev}
                disabled={!canGoPrevious}
                variant="ghost"
                size="icon"
                aria-label="Previous"
                className={`md:-left-20 ${navButtonClasses} ${previousGlows ? KEYBOARD_ENTER_GLOW : ''}`}
              >
                <ChevronLeft className="size-10 md:size-14" />
              </Button>
            )}

            <Button
              ref={forwardButtonRef}
              id={nextId}
              onClick={goForward}
              onMouseDown={keepFocusOnTap}
              disabled={!canGoForward}
              variant="ghost"
              size="icon"
              aria-label="Next"
              className={`ml-auto md:-right-20 ${navButtonClasses} ${nextGlowClass}`}
            >
              <ChevronRight className="size-10 md:size-14" />
            </Button>
          </div>
        </div>

        <div className="mt-6 w-full max-w-md">
          {error && (
            <p className="mb-4 text-center text-destructive">{error}</p>
          )}

          {isAnswering && (
            <form
              className="relative w-full"
              data-answer-form
              onSubmit={(e) => {
                e.preventDefault();
                if (view.answerInput.trim()) handKeyboardToHold();
                act.submit();
              }}
            >
              <Input
                id={answerId}
                type="text"
                value={view.answerInput}
                onChange={(e) => act.type(e.target.value)}
                onFocus={() => setAnswerFocuses((count) => count + 1)}
                ref={focusAnswerInPlace}
                {...TYPED_ANSWER}
                className={answerInputClasses}
              />
              <Button
                type="submit"
                onMouseDown={keepFocusOnTap}
                variant="ghost"
                size="icon"
                aria-label="Submit"
                disabled={!view.answerInput.trim()}
                className={`absolute right-0 top-1/2 -translate-y-1/2 active:translate-y-[-50%] text-white/50 disabled:opacity-40 ${submitGlows ? ENTER_GLOW : ''}`}
              >
                <CornerDownLeft className="size-7" />
              </Button>
            </form>
          )}

          {isAnswering && cardScreen.refusal && (
            <p
              role="status"
              className="mt-2 text-center text-sm text-amber-100"
            >
              {cardScreen.refusal}
            </p>
          )}

          {isAnswering && (
            <div className="mt-2 text-center pointer-coarse:mt-5">
              <button
                type="button"
                onClick={() => {
                  handKeyboardToHold();
                  act.dontKnow();
                }}
                onMouseDown={keepFocusOnTap}
                className="touch-target cursor-pointer text-sm text-white/50 underline hover:text-white/80"
              >
                I don't know
              </button>
            </div>
          )}

          {(isGraded || isReviewing) && displayResult ? (
            <>
              <div
                role="group"
                aria-labelledby={yourAnswerId}
                className="py-2 text-center"
              >
                <p
                  id={yourAnswerId}
                  className="text-xs uppercase tracking-wide text-white/50"
                >
                  Your answer
                </p>
                {/* As typed, in its own case */}
                <p className="text-3xl font-bold tracking-wide text-white">
                  {displayResult.userAnswer ?? "I don't know"}
                </p>
                {displayCard && (
                  <CardAnswersSummary
                    card={displayCard}
                    onOpen={() => startEditing(true)}
                    caption="Accepted answers"
                    disabled={isEditing}
                    className="mx-auto max-w-md text-center"
                  />
                )}
                {isChoosingAnswer && displayCard && (
                  <div
                    role="group"
                    aria-labelledby={answerChoiceId}
                    className="mt-3 text-sm"
                  >
                    <p id={answerChoiceId} className="text-white/70">
                      Which answer is yours another way of saying?
                    </p>
                    <div className="mt-2 flex flex-wrap justify-center gap-2">
                      {displayCard.answers.map((answer, i) => (
                        <Button
                          key={answer.id}
                          // Enter now chooses an answer
                          autoFocus={i === 0}
                          type="button"
                          size="sm"
                          disabled={isAcceptingAnswer}
                          onClick={() => {
                            // The choice goes once made
                            focusNavigation();
                            act.accept(displayResult.attemptId, answer.id);
                          }}
                          className="bg-white/20 text-white hover:bg-white/30"
                        >
                          {answer.text}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          act.cancelChoosing();
                          focusNavigation();
                        }}
                        className="text-white/70 hover:bg-white/10 hover:text-white"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
              {displayCard && (
                <CardHistory
                  key={displayCard.id}
                  cardId={displayCard.id}
                  direction={itemDirection}
                  // Coming back in this session, whatever its schedule says
                  showsNextReview={!cardScreen?.retryWaiting}
                />
              )}
            </>
          ) : isIdle && !resumable ? (
            // How to study, below the title card before a session, and in
            // Today's Review which decks it takes
            <>
              <SessionPicker
                sessionType={sessionType}
                onSessionType={setSessionType}
                studyMode={studyMode}
                onStudyMode={setStudyMode}
                offersReviewRetired={offersReviewRetired}
                // Each deck's own Cram Date counts in a review
                cramDate={
                  deck && !review
                    ? {
                        value: deck.cramUntil?.slice(0, 10) ?? null,
                        pace:
                          preview && 'cramPace' in preview
                            ? preview.cramPace
                            : null,
                        isPaceKept: isPreviewKept,
                        hasFailed: cramDateFailed,
                        onChange: act.setCramDate,
                      }
                    : undefined
                }
                direction={
                  labels && {
                    value: direction,
                    labels,
                    onChange: setDirection,
                  }
                }
              />
              {preview && !isPreviewKept && (
                <WouldEnd sessions={preview.wouldEnd} />
              )}
              {review && todayQuery.data && (
                <ReviewDecks
                  decks={todayQuery.data.review.decks}
                  onTick={setDecksTicked.mutate}
                />
              )}
            </>
          ) : !isAnswering ? (
            // Holds the answer's place, label included
            <div className="py-2 text-center" aria-hidden>
              <p className="text-xs">&nbsp;</p>
              <p className="text-3xl">&nbsp;</p>
            </div>
          ) : null}

          {isIdle && resumable && (
            <div className="mt-2 text-center pointer-coarse:mt-5">
              <button
                type="button"
                onClick={act.abandon}
                className="touch-target cursor-pointer text-sm text-white/50 underline hover:text-white/80"
              >
                Abandon {noun}
              </button>
            </div>
          )}

          {(isAnswering || isGraded) && (
            <div className="mt-2 text-center pointer-coarse:mt-5">
              <button
                type="button"
                onClick={act.finish}
                className="touch-target cursor-pointer text-sm text-white/50 underline hover:text-white/80"
              >
                Finish {noun}
              </button>
            </div>
          )}
        </div>
      </StudyStage>

      {isTouchScreen && (
        // Set up as the answer is, as the keyboard it holds is the one
        // each answer takes over
        <input
          ref={keyboardHoldRef}
          aria-hidden
          tabIndex={-1}
          {...TYPED_ANSWER}
          data-keyboard-hold
          className="pointer-events-none fixed left-0 top-0 h-px w-px text-base opacity-0"
        />
      )}
      {keptKeyboardSpace !== null && (
        <div
          aria-hidden
          data-keyboard-room
          style={{ height: keptKeyboardSpace }}
        />
      )}
    </CenteredPage>
  );
}
