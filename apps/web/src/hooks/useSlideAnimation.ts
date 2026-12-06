import { useCallback, useEffect, useRef, useState } from 'react';
import { type Flashcard } from '@/lib/cards';
import { type GradedAnswer } from '@/lib/recallGrades';

/**
 * In Today's Review, the deck a card is from and, on a Reversible Deck, the
 * Direction Label it's asked by, drawn over the card's top (#151).
 */
export type CardHeader = { deckName: string; label: string | null };

export type CardSnapshot = {
  card: Pick<Flashcard, 'front' | 'canonicalAnswer' | 'answers'>;
  header: CardHeader | null;
  result: GradedAnswer | null;
  isFlipped: boolean;
  queueLength: number;
  progress: string | undefined;
};

type CurrentDisplay = {
  card: CardSnapshot['card'] | null;
  header: CardHeader | null;
  result: CardSnapshot['result'];
  isFlipped: boolean;
  queueLength: number;
  progress: string | undefined;
};

export function useSlideAnimation(
  current: CurrentDisplay,
  onNext: () => void,
  onBack: () => void,
) {
  const [slideKey, setSlideKey] = useState(0);
  const [slideDirection, setSlideDirection] = useState<'left' | 'right' | null>(
    null,
  );
  const [lastNavDirection, setLastNavDirection] = useState<'forward' | 'back'>(
    'forward',
  );
  const [exitingCard, setExitingCard] = useState<CardSnapshot | null>(null);

  // Ref to snapshot current display state before navigation.
  // Updated on every render so it's always current when event handlers read it.
  const displayRef = useRef<CardSnapshot>({
    card: current.card ?? { front: '', canonicalAnswer: '', answers: [] },
    header: current.header,
    result: current.result,
    isFlipped: current.isFlipped,
    queueLength: current.queueLength,
    progress: current.progress,
  });
  useEffect(() => {
    displayRef.current = {
      card: current.card ?? { front: '', canonicalAnswer: '', answers: [] },
      header: current.header,
      result: current.result,
      isFlipped: current.isFlipped,
      queueLength: current.queueLength,
      progress: current.progress,
    };
  });

  const handleSlideEnd = useCallback(() => {
    setExitingCard(null);
    setSlideDirection(null);
  }, []);

  // Fallback cleanup — onAnimationEnd doesn't fire in JSDOM
  useEffect(() => {
    if (!exitingCard) return;
    const timer = setTimeout(handleSlideEnd, 400);
    return () => clearTimeout(timer);
  }, [exitingCard, handleSlideEnd]);

  /**
   * Slides what's on screen out, left going forward or right going back,
   * as `action` brings on what comes next.
   */
  const slideTo = useCallback(
    (direction: 'left' | 'right', action: () => void) => {
      setExitingCard(displayRef.current);
      setSlideDirection(direction);
      setSlideKey((k) => k + 1);
      setLastNavDirection(direction === 'left' ? 'forward' : 'back');
      action();
    },
    [],
  );

  const slideToNext = useCallback(
    () => slideTo('left', onNext),
    [slideTo, onNext],
  );

  const slideToPrev = useCallback(
    () => slideTo('right', onBack),
    [slideTo, onBack],
  );

  return {
    slideKey,
    slideDirection,
    lastNavDirection,
    setLastNavDirection,
    exitingCard,
    handleSlideEnd,
    slideTo,
    slideToNext,
    slideToPrev,
  };
}
