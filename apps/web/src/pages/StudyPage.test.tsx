import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from 'api/app';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StudyPage from './StudyPage';
import { TRPCClientError } from '@trpc/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { trpc } from '@/lib/trpc';
import { expectPencilOnHoverAndFocus } from '@/test-helpers/editPencil';

// Mock tRPC hooks
const mockInvalidateDeck = vi.fn();
const mockInvalidateCards = vi.fn();
const mockInvalidateHistory = vi.fn();
const mockInvalidateActiveSession = vi.fn();
const mockInvalidateQueuePreview = vi.fn();
const mockSetActiveSession = vi.fn();
const mockInvalidateToday = vi.fn();

vi.mock('@/lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(() => ({
      deck: { getById: { invalidate: mockInvalidateDeck } },
      card: {
        listByDeck: { invalidate: mockInvalidateCards },
        history: { invalidate: mockInvalidateHistory },
      },
      study: {
        activeSession: {
          invalidate: mockInvalidateActiveSession,
          setData: mockSetActiveSession,
        },
        queuePreview: { invalidate: mockInvalidateQueuePreview },
      },
      today: { get: { invalidate: mockInvalidateToday } },
    })),
    card: {
      update: { useMutation: vi.fn() },
      delete: { useMutation: vi.fn() },
      markKnown: { useMutation: vi.fn() },
      retire: { useMutation: vi.fn() },
      unretire: { useMutation: vi.fn() },
      undoRetire: { useMutation: vi.fn() },
      restoreVersion: { useMutation: vi.fn() },
      history: { useQuery: vi.fn() },
    },
    deck: {
      getById: {
        useQuery: vi.fn(),
      },
      restore: { useMutation: vi.fn(() => ({ mutate: vi.fn() })) },
      update: { useMutation: vi.fn(() => ({ mutate: vi.fn() })) },
    },
    today: {
      get: { useQuery: vi.fn(() => ({ data: undefined })) },
      setDecksTicked: { useMutation: vi.fn(() => ({ mutate: vi.fn() })) },
    },
    study: {
      startReview: { useMutation: vi.fn(() => ({ mutate: vi.fn() })) },
      reviewPreview: { useQuery: vi.fn(() => ({ data: undefined })) },
      activeReview: { useQuery: vi.fn(() => ({ data: undefined })) },
      startSession: { useMutation: vi.fn() },
      submitAnswer: { useMutation: vi.fn() },
      dontKnow: { useMutation: vi.fn() },
      finishSession: { useMutation: vi.fn() },
      acceptAnswer: { useMutation: vi.fn() },
      abandonSession: { useMutation: vi.fn() },
      queuePreview: { useQuery: vi.fn() },
      activeSession: { useQuery: vi.fn() },
    },
  },
}));

const mockDeck = {
  id: 'deck-1',
  name: 'Test Deck',
  userId: 'user-1',
  description: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  cards: [
    {
      id: 'card-1',
      deckId: 'deck-1',
      front: 'What is 2+2?',
      canonicalAnswers: [
        {
          id: 'answer-4',
          text: '4',
          isPrimary: true,
          acceptedVariants: [] as { id: string; text: string }[],
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: 'card-2',
      deckId: 'deck-1',
      front: 'Capital of France?',
      canonicalAnswers: [
        {
          id: 'answer-Paris',
          text: 'Paris',
          isPrimary: true,
          acceptedVariants: [],
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ],
};

// The session startSession hands back: one item per deck card, in order,
// none answered yet.
const mockSession = {
  id: 'session-1',
  direction: 'FORWARD',
  studyMode: 'STUDY',
  items: mockDeck.cards.map((card, i) => ({
    id: `item-${i + 1}`,
    card,
    direction: 'FORWARD',
    status: 'PENDING',
    isRetry: false,
    attempts: [] as { id: string; userAnswer: string; recallGrade: string }[],
  })),
};

/** mockSession in one Study Direction, each item asked that way, as a deck's own session is. */
const sessionIn = (direction: string) => ({
  ...mockSession,
  direction,
  items: mockSession.items.map((item) => ({ ...item, direction })),
});

/** The session summary's grades, each with its count, in order. */
function summaryGrades() {
  return within(screen.getByRole('list', { name: 'Grades' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

/**
 * The graded card's result, once the card has slid in: it's drawn again as
 * the slide ends, so a click on the sliding card's buttons can be lost. The
 * cards either side of a slide both show theirs, so this waits for the slide
 * first, by label, as polling for a role would slow every test using it.
 */
function findResult() {
  return waitFor(() => {
    expect(screen.getByLabelText('Edit card')).toBeEnabled();
    return screen.getByTestId('result');
  });
}

/** An error from the API, as the client gets it. */
const apiError = (code: string, message: string) =>
  new TRPCClientError(message, {
    result: { error: { data: { code } } },
  } as unknown as ConstructorParameters<typeof TRPCClientError>[1]);

/**
 * The study page for a deck; `strict` in StrictMode, as the dev server
 * renders it, attaching and detaching refs and effects an extra time.
 */
function renderStudyPage(deckId = 'deck-1', { strict = false } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/decks/${deckId}`]}>
        <Routes>
          <Route path="/decks/:deckId" element={<StudyPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );

  return render(strict ? <StrictMode>{page}</StrictMode> : page, {
    wrapper: TooltipProvider,
  });
}

function setupMocksWithStartSession(resultOverride?: 'correct' | 'incorrect') {
  vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
    data: mockDeck,
    isLoading: false,
    isError: false,
  } as ReturnType<typeof trpc.deck.getById.useQuery>);

  vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
    onSuccess?: (data: typeof mockSession | null) => void;
  }) => {
    return {
      mutate: vi.fn(() => {
        opts?.onSuccess?.(mockSession);
      }),
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>;
  }) as unknown as typeof trpc.study.startSession.useMutation);

  vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn((args) => {
      return Promise.resolve({
        id: 'attempt-1',
        userAnswer: args.userAnswer,
        recallGrade: resultOverride === 'incorrect' ? 'MISSED' : 'NAILED',
      });
    }),
  } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);

  vi.mocked(trpc.study.dontKnow.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(() =>
      Promise.resolve({
        id: 'attempt-1',
        userAnswer: null,
        recallGrade: 'MISSED',
      }),
    ),
  } as unknown as ReturnType<typeof trpc.study.dontKnow.useMutation>);

  vi.mocked(trpc.study.finishSession.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn((args) => {
      return Promise.resolve({
        id: args.id,
        endedAt: new Date(),
        userId: 'user-1',
        deckId: 'deck-1',
        startedAt: new Date(),
      });
    }),
  } as unknown as ReturnType<typeof trpc.study.finishSession.useMutation>);
}

function setupBasicMocks() {
  vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
    data: mockDeck,
    isLoading: false,
    isError: false,
  } as ReturnType<typeof trpc.deck.getById.useQuery>);

  vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);

  vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);

  vi.mocked(trpc.study.dontKnow.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof trpc.study.dontKnow.useMutation>);

  vi.mocked(trpc.study.finishSession.useMutation).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  } as unknown as ReturnType<typeof trpc.study.finishSession.useMutation>);
}

const mockUpdateCard = vi.fn();
const mockDeleteCard = vi.fn();
const mockMarkKnown = vi.fn();
const mockRestoreVersion = vi.fn();

type UpdateOptions = Parameters<typeof trpc.card.update.useMutation>[0];
type DeleteOptions = Parameters<typeof trpc.card.delete.useMutation>[0];
type MarkKnownOptions = Parameters<typeof trpc.card.markKnown.useMutation>[0];
type RestoreOptions = Parameters<
  typeof trpc.card.restoreVersion.useMutation
>[0];

/** card-1, the "What is 2+2?" card, with the given variants of its answer. */
function cardOneWithVariants(variants: { id: string; text: string }[]) {
  const [card] = mockDeck.cards;
  return {
    ...card,
    canonicalAnswers: [
      { ...card.canonicalAnswers[0], acceptedVariants: variants },
    ],
  };
}

/** What a card asks, which changing resets its progress. */
function whatCardAsks(front: string, answers: { text: string }[]) {
  return [front, ...answers.map((answer) => answer.text).sort()].join('\n');
}

/**
 * Card edits and deletions that succeed, answering the way the API does,
 * or saying `progressReset` of every save when it's given.
 */
function mockCardMutations({
  progressReset,
}: { progressReset?: boolean } = {}) {
  const asked = new Map(
    mockDeck.cards.map((card) => [
      card.id,
      whatCardAsks(card.front, card.canonicalAnswers),
    ]),
  );
  vi.mocked(trpc.card.update.useMutation).mockImplementation(((
    opts?: UpdateOptions,
  ) => ({
    mutate: mockUpdateCard.mockImplementation(
      (input: {
        cardId: string;
        front?: string;
        canonicalAnswers: {
          id?: string;
          text: string;
          acceptedVariants?: string[];
        }[];
      }) => {
        // An update without a front keeps the card's
        const front =
          input.front ??
          mockDeck.cards.find((card) => card.id === input.cardId)!.front;
        const asks = whatCardAsks(front, input.canonicalAnswers);
        const reset = progressReset ?? asks !== asked.get(input.cardId);
        asked.set(input.cardId, asks);
        return opts?.onSuccess?.(
          {
            id: input.cardId,
            front,
            canonicalAnswers: input.canonicalAnswers.map((answer, i) => ({
              id: answer.id ?? `answer-new-${i}`,
              text: answer.text,
              isPrimary: i === 0,
              acceptedVariants: (answer.acceptedVariants ?? []).map((text) => ({
                id: `variant-${text}`,
                text,
              })),
            })),
            progressReset: reset,
          } as never,
          input as never,
          undefined,
          {} as never,
        );
      },
    ),
    isPending: false,
  })) as unknown as typeof trpc.card.update.useMutation);
  vi.mocked(trpc.card.delete.useMutation).mockImplementation(((
    opts?: DeleteOptions,
  ) => ({
    mutate: mockDeleteCard.mockImplementation((input: { cardId: string }) =>
      opts?.onSuccess?.(
        { success: true } as never,
        input as never,
        undefined,
        {} as never,
      ),
    ),
    isPending: false,
  })) as unknown as typeof trpc.card.delete.useMutation);
  vi.mocked(trpc.card.markKnown.useMutation).mockImplementation(((
    opts?: MarkKnownOptions,
  ) => ({
    mutate: mockMarkKnown.mockImplementation((input: { cardIds: string[] }) =>
      opts?.onSuccess?.(
        { markedCount: input.cardIds.length } as never,
        input as never,
        undefined,
        {} as never,
      ),
    ),
    isPending: false,
  })) as unknown as typeof trpc.card.markKnown.useMutation);
  // Restores card-1's version 1, "What is two plus two?", answers 4 and four
  vi.mocked(trpc.card.restoreVersion.useMutation).mockImplementation(((
    opts?: RestoreOptions,
  ) => ({
    mutate: mockRestoreVersion.mockImplementation(
      (input: { cardId: string; versionId: string }) =>
        opts?.onSuccess?.(
          {
            id: input.cardId,
            front: 'What is two plus two?',
            canonicalAnswers: [
              {
                id: 'answer-4',
                text: '4',
                isPrimary: true,
                acceptedVariants: [],
              },
              {
                id: 'answer-four',
                text: 'four',
                isPrimary: false,
                acceptedVariants: [],
              },
            ],
          } as never,
          input as never,
          undefined,
          {} as never,
        ),
    ),
    isPending: false,
  })) as unknown as typeof trpc.card.restoreVersion.useMutation);
}

const mockAcceptAnswer = vi.fn();

/** "My answer was correct" succeeding, regraded through a new variant. */
function mockAcceptAnswerMutation() {
  vi.mocked(trpc.study.acceptAnswer.useMutation).mockReturnValue({
    mutateAsync: mockAcceptAnswer.mockImplementation(() =>
      Promise.resolve({
        recallGrade: 'NAILED',
        accentMismatch: false,
        matchedVariant: 'four',
        card: cardOneWithVariants([{ id: 'variant-four', text: 'four' }]),
      }),
    ),
    isPending: false,
  } as unknown as ReturnType<typeof trpc.study.acceptAnswer.useMutation>);
}

type QueuePreview = {
  sessionSize: number;
  dueCount: number;
  newCount: number;
  nextDueAt: string | null;
  cramPace?: { newPerDay: number; inSession: number } | null;
  wouldEnd?: { id: string; kind: string; deckName: string | null }[];
};

/** What a session started now would hold; both cards, NEW, by default. */
function mockQueuePreview(
  preview: QueuePreview = {
    sessionSize: 2,
    dueCount: 0,
    newCount: 2,
    nextDueAt: null,
    cramPace: null,
  },
  { isPlaceholderData = false } = {},
) {
  vi.mocked(trpc.study.queuePreview.useQuery).mockReturnValue({
    // Nothing for Start to end, unless given
    data: { wouldEnd: [], ...preview },
    isPlaceholderData,
  } as unknown as ReturnType<typeof trpc.study.queuePreview.useQuery>);
}

/** Starts studying with card-1's answer, "4", accepting "four". */
async function startStudyingWithVariants() {
  setupMocksWithStartSession();
  const session = {
    ...mockSession,
    items: [
      {
        ...mockSession.items[0],
        card: cardOneWithVariants([{ id: 'variant-four', text: 'four' }]),
      },
      mockSession.items[1],
    ],
  };
  vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
    onSuccess?: (data: typeof session) => void;
  }) => ({
    mutate: vi.fn(() => opts?.onSuccess?.(session)),
    mutateAsync: vi.fn(),
  })) as unknown as typeof trpc.study.startSession.useMutation);
  const user = userEvent.setup();
  renderStudyPage();
  await user.click(screen.getByRole('button', { name: /test deck/i }));
  return user;
}

const DAY = 24 * 60 * 60 * 1000;

type CardHistory = {
  progress: {
    lifecycleState: string;
    dueAt: string | null;
    isKnown: boolean;
    canRetire?: boolean;
  } | null;
  versions: {
    id: string;
    number: number;
    front: string;
    canonicalAnswers: string[];
    acceptedVariants: string[][] | null;
    sourceModel: string | null;
    restoredFromNumber: number | null;
    startedAt: string;
    endedAt: string | null;
    isCurrent: boolean;
    canRestore: boolean;
    attempts: {
      id: string;
      userAnswer: string | null;
      recallGrade: string;
      createdAt: string;
    }[];
    answeredCount: number;
    rightCount: number;
  }[];
  unversioned: {
    attempts: CardHistory['versions'][number]['attempts'];
    answeredCount: number;
    rightCount: number;
  } | null;
};

/** card-1's history: three answers to its current version, two right. */
function historyOfCardOne(): CardHistory {
  return {
    progress: {
      lifecycleState: 'LEARNING',
      isKnown: false,
      dueAt: new Date(Date.now() + 2 * DAY + 60 * 60 * 1000).toISOString(),
    },
    versions: [
      {
        id: 'version-2',
        number: 2,
        front: 'What is 2+2?',
        canonicalAnswers: ['4'],
        acceptedVariants: [[]],
        sourceModel: null,
        restoredFromNumber: null,
        startedAt: '2026-10-20T12:00:00.000Z',
        endedAt: null,
        isCurrent: true,
        canRestore: false,
        attempts: [
          {
            id: 'attempt-3',
            userAnswer: '4',
            recallGrade: 'NAILED',
            createdAt: '2026-10-24T12:00:00.000Z',
          },
          {
            id: 'attempt-2',
            userAnswer: null,
            recallGrade: 'MISSED',
            createdAt: '2026-10-22T12:00:00.000Z',
          },
          {
            id: 'attempt-1',
            userAnswer: 'four',
            recallGrade: 'NAILED',
            createdAt: '2026-10-21T12:00:00.000Z',
          },
        ],
        answeredCount: 3,
        rightCount: 2,
      },
      {
        id: 'version-1',
        number: 1,
        front: 'What is two plus two?',
        canonicalAnswers: ['4', 'four'],
        acceptedVariants: [['IV'], []],
        sourceModel: null,
        restoredFromNumber: null,
        startedAt: '2026-10-01T12:00:00.000Z',
        endedAt: '2026-10-20T12:00:00.000Z',
        isCurrent: false,
        canRestore: true,
        attempts: [
          {
            id: 'attempt-0',
            userAnswer: 'five',
            recallGrade: 'MISSED',
            createdAt: '2026-10-02T12:00:00.000Z',
          },
        ],
        answeredCount: 1,
        rightCount: 0,
      },
    ],
    unversioned: null,
  };
}

/** Each card's history; card-1's by default, others with no answers. */
function mockCardHistory(
  history: (cardId: string) => CardHistory = (cardId) =>
    cardId === 'card-1'
      ? historyOfCardOne()
      : {
          progress: { lifecycleState: 'NEW', dueAt: null, isKnown: false },
          versions: [
            {
              ...historyOfCardOne().versions[0],
              front: 'Capital of France?',
              canonicalAnswers: ['Paris'],
              attempts: [],
              answeredCount: 0,
              rightCount: 0,
            },
          ],
          unversioned: null,
        },
) {
  vi.mocked(trpc.card.history.useQuery).mockImplementation(((input: {
    cardId: string;
  }) => ({
    data: history(input.cardId),
    isLoading: false,
    isError: false,
  })) as unknown as typeof trpc.card.history.useQuery);
}

const mockAbandonSession = vi.fn();

/**
 * The deck's unfinished session to resume, none by default, and abandoning
 * it succeeding.
 */
function mockActiveSession(session: unknown = null) {
  vi.mocked(trpc.study.activeSession.useQuery).mockReturnValue({
    data: session,
  } as unknown as ReturnType<typeof trpc.study.activeSession.useQuery>);
  vi.mocked(trpc.study.abandonSession.useMutation).mockImplementation(((opts?: {
    onSuccess?: () => void;
  }) => ({
    mutate: mockAbandonSession.mockImplementation(() => opts?.onSuccess?.()),
    isPending: false,
  })) as unknown as typeof trpc.study.abandonSession.useMutation);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCardMutations();
  // Retiring and unretiring, which tests that use them mock themselves
  for (const procedure of [
    trpc.card.retire,
    trpc.card.unretire,
    trpc.card.undoRetire,
  ]) {
    vi.mocked(procedure.useMutation).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as never);
  }
  mockAcceptAnswerMutation();
  mockQueuePreview();
  mockCardHistory();
  mockActiveSession();
});

describe('StudyPage', () => {
  it('says an archived deck is archived, with Restore, and offers no study', () => {
    setupBasicMocks();
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: { ...mockDeck, archivedAt: '2026-10-01T12:00:00.000Z' },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof trpc.deck.getById.useQuery>);
    renderStudyPage();

    expect(
      screen.getByRole('heading', { name: /test deck/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/this deck is archived/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Restore deck' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /test deck/i }),
    ).not.toBeInTheDocument();
  });

  it('leaves the answer as typed, a phone neither capitalising nor correcting it (#147)', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    const answer = await screen.findByRole('textbox');

    expect(answer).toHaveAttribute('autocapitalize', 'none');
    expect(answer).toHaveAttribute('autocorrect', 'off');
    expect(answer).toHaveAttribute('spellcheck', 'false');
    // In its own case, as typed, rather than drawn in capitals
    expect(answer).not.toHaveClass('uppercase');
  });

  it('shows deck name and start button before studying', () => {
    setupBasicMocks();
    renderStudyPage();
    expect(
      screen.getByRole('heading', { name: /test deck/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /test deck/i }),
    ).toBeInTheDocument();
  });

  it('says how many cards a session would hold before it starts', () => {
    setupBasicMocks();
    mockQueuePreview({
      sessionSize: 1,
      dueCount: 1,
      newCount: 0,
      nextDueAt: null,
    });
    renderStudyPage();

    expect(
      screen.getByRole('button', { name: /test deck/i }),
    ).toHaveTextContent('1 to study · 2 in deck');
  });

  it("says beforehand when its Start would end an unfinished Today's Review", () => {
    setupBasicMocks();
    mockQueuePreview({
      sessionSize: 1,
      dueCount: 1,
      newCount: 0,
      nextDueAt: null,
      wouldEnd: [{ id: 'review-1', kind: 'TODAYS_REVIEW', deckName: null }],
    });
    renderStudyPage();

    expect(screen.getByRole('status')).toHaveTextContent(
      "Starting ends your unfinished Today's Review, keeping its answers.",
    );
  });

  it('says when nothing is due, and when the next card is', () => {
    setupBasicMocks();
    mockQueuePreview({
      sessionSize: 0,
      dueCount: 0,
      newCount: 0,
      nextDueAt: '2026-10-28T17:30:00.000Z',
    });
    renderStudyPage();

    // Nothing to start, so the title card isn't a button
    expect(
      screen.queryByRole('button', { name: /test deck/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Nothing due · 2 in deck')).toBeInTheDocument();
    expect(screen.getByText(/next card due .*oct 28/i)).toBeInTheDocument();
  });

  it("keeps what the title card says, marked busy, while another option's preview loads", () => {
    setupBasicMocks();
    mockQueuePreview(
      { sessionSize: 1, dueCount: 1, newCount: 0, nextDueAt: null },
      { isPlaceholderData: true },
    );
    renderStudyPage();

    const details = screen.getByText('1 to study · 2 in deck').parentElement;
    expect(details).toHaveAttribute('aria-busy', 'true');
    expect(details).toHaveClass('opacity-60');
    expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ placeholderData: expect.any(Function) }),
    );
  });

  it("doesn't take a kept preview's nothing to study as the new option's", () => {
    setupBasicMocks();
    mockQueuePreview(
      { sessionSize: 0, dueCount: 0, newCount: 0, nextDueAt: null },
      { isPlaceholderData: true },
    );
    renderStudyPage();

    expect(screen.getByText('Nothing due · 2 in deck')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /test deck/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('words a kept preview for the mode it came from until the new one loads', async () => {
    setupBasicMocks();
    const nothingDue = {
      sessionSize: 0,
      dueCount: 0,
      newCount: 0,
      nextDueAt: '2026-10-28T17:30:00.000Z',
    };
    mockQueuePreview(nothingDue);
    const user = userEvent.setup();
    renderStudyPage();
    expect(screen.getByText('Nothing due · 2 in deck')).toBeInTheDocument();

    mockQueuePreview(nothingDue, { isPlaceholderData: true });
    await user.click(
      within(screen.getByRole('group', { name: 'Study mode' })).getByRole(
        'button',
        { name: /drill weakest/i },
      ),
    );

    expect(screen.getByText('Nothing due · 2 in deck')).toBeInTheDocument();
    expect(screen.getByText(/next card due .*oct 28/i)).toBeInTheDocument();
    expect(screen.queryByText(/nothing to drill/i)).not.toBeInTheDocument();

    mockQueuePreview(nothingDue);
    await user.click(screen.getByRole('button', { name: /quick/i }));

    expect(
      screen.getByText('Nothing to drill · 2 in deck'),
    ).toBeInTheDocument();
  });

  it("shows the session's size on the title card once it has started", async () => {
    setupMocksWithStartSession();
    const oneCardSession = { ...mockSession, items: [mockSession.items[0]] };
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
      onSuccess?: (data: typeof oneCardSession) => void;
    }) => ({
      mutate: vi.fn(() => opts?.onSuccess?.(oneCardSession)),
      mutateAsync: vi.fn(),
    })) as unknown as typeof trpc.study.startSession.useMutation);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.click(screen.getByRole('button', { name: /previous/i }));

    expect(await screen.findByText('1 card')).toBeInTheDocument();
  });

  it('shows card front and answer input after starting', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));

    expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit/i })).toBeInTheDocument();
    // Correct answer should not be visible yet
    expect(screen.queryByTestId('correct-answer')).not.toBeInTheDocument();
  });

  it('shows correct result with question and answer on card', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
    });
    // Card shows both question and correct answer
    const answerArea = screen.getByTestId('correct-answer');
    expect(answerArea).toHaveTextContent('What is 2+2?');
    expect(answerArea).toHaveTextContent('4');
    expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
  });

  it('shows incorrect result after submitting wrong answer', async () => {
    setupMocksWithStartSession('incorrect');

    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '5');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Needs review');
    });
    const answerArea = screen.getByTestId('correct-answer');
    expect(answerArea).toHaveTextContent('4');
  });

  it('submits answer on Enter key press', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4{Enter}');

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
    });
  });

  it('advances to next card on Enter key during result phase', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
    });

    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(screen.getByText('Capital of France?')).toBeInTheDocument();
    });
    expect(screen.getByText('Card 2 of 2')).toBeInTheDocument();
  });

  it('shows progress indicator during study', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));

    expect(screen.getByText('Card 1 of 2')).toBeInTheDocument();
  });

  it('advances to next card after clicking Next', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /next/i }));

    await waitFor(() => {
      expect(screen.getByText('Capital of France?')).toBeInTheDocument();
    });
    expect(screen.getByText('Card 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('shows session complete after answering all cards', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    // Card 1
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /next/i }));

    // Card 2
    await waitFor(() => {
      expect(screen.getByText('Capital of France?')).toBeInTheDocument();
    });
    await user.type(screen.getByRole('textbox'), 'Paris');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /next/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /session complete/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/you answered 2 of 2 cards/i)).toBeInTheDocument();
  });

  describe('a missed card coming back', () => {
    type Graded = { recallGrade: string; retryItem: { id: string } | null };
    const missed: Graded = { recallGrade: 'MISSED', retryItem: null };
    const nailed: Graded = { recallGrade: 'NAILED', retryItem: null };
    /** A miss that brings its card back as the Retry given. */
    const missedWithRetry = (id: string): Graded => ({
      ...missed,
      retryItem: { id },
    });

    /** The server's grades for the session's answers, in the order given. */
    function mockGrades(grades: Graded[]) {
      setupMocksWithStartSession();
      const results = [...grades];
      const answer = (itemId: string, userAnswer: string | null) =>
        Promise.resolve({
          id: `attempt-${itemId}`,
          userAnswer,
          ...results.shift(),
        });
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutate: vi.fn(),
        mutateAsync: vi.fn(
          ({ itemId, userAnswer }: { itemId: string; userAnswer: string }) =>
            answer(itemId, userAnswer),
        ),
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
      vi.mocked(trpc.study.dontKnow.useMutation).mockReturnValue({
        mutate: vi.fn(),
        mutateAsync: vi.fn(({ itemId }: { itemId: string }) =>
          answer(itemId, null),
        ),
      } as unknown as ReturnType<typeof trpc.study.dontKnow.useMutation>);
    }

    async function startStudying(grades: Graded[]) {
      mockGrades(grades);
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      return user;
    }

    async function next(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole('button', { name: /next/i }));
    }

    async function answer(
      user: ReturnType<typeof userEvent.setup>,
      text: string,
    ) {
      await user.type(await screen.findByRole('textbox'), `${text}{Enter}`);
      await findResult();
    }

    async function dontKnow(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        await screen.findByRole('button', { name: /i don't know/i }),
      );
      await findResult();
    }

    it('comes back after the last card, counted as a Retry, not another card', async () => {
      const user = await startStudying([missedWithRetry('retry-1'), nailed]);

      await dontKnow(user);
      await next(user);
      expect(await screen.findByText('Card 2 of 2')).toBeInTheDocument();
      await answer(user, 'Paris');
      await next(user);

      expect(await screen.findByText('Retry 1 of 1')).toBeInTheDocument();
    });

    it("leaves out when it's next reviewed while its Retry is waiting", async () => {
      const user = await startStudying([missedWithRetry('retry-1')]);

      await dontKnow(user);

      const history = await screen.findByRole('region', {
        name: /your history with this card/i,
      });
      expect(history).toHaveTextContent('Still learning');
      expect(history).not.toHaveTextContent('Next review');
    });

    it("says when it's next reviewed once no Retry is waiting", async () => {
      const user = await startStudying([
        missedWithRetry('retry-1'),
        nailed,
        nailed,
      ]);
      await dontKnow(user);
      await next(user);
      await answer(user, 'Paris');
      await next(user);

      await answer(user, '4');

      const history = await screen.findByRole('region', {
        name: /your history with this card/i,
      });
      expect(history).toHaveTextContent(
        'Still learning · Next review in 2 days',
      );
    });
  });

  it("records I don't know as a miss and shows the answer", async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.click(screen.getByRole('button', { name: /i don't know/i }));

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Needs review');
    });
    expect(screen.getByTestId('correct-answer')).toHaveTextContent('4');
    expect(
      vi.mocked(trpc.study.dontKnow.useMutation).mock.results[0]?.value
        .mutateAsync,
    ).toHaveBeenCalledWith({ itemId: 'item-1' });
  });

  it('finishes the session early and summarises the cards answered', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4{Enter}');
    await findResult();
    await user.click(screen.getByRole('button', { name: /finish session/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /session complete/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/you answered 1 of 2 cards/i)).toBeInTheDocument();
    expect(
      vi.mocked(trpc.study.finishSession.useMutation).mock.results[0]?.value
        .mutateAsync,
    ).toHaveBeenCalledWith({ id: 'session-1' });
  });

  it('shows an error and stays on the card when finishing fails', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.finishSession.useMutation).mockReturnValue({
      mutateAsync: vi.fn(() => Promise.reject(new Error('network'))),
    } as unknown as ReturnType<typeof trpc.study.finishSession.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.click(screen.getByRole('button', { name: /finish session/i }));

    await waitFor(() => {
      expect(screen.getByText(/failed to finish/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('heading', { name: /session complete/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
  });

  it('shows the accented answer and flags the accents after an Accent Mismatch', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
      mutateAsync: vi.fn((args) =>
        Promise.resolve({
          id: 'attempt-1',
          userAnswer: args.userAnswer,
          recallGrade: 'GOOD',
          accentMismatch: true,
        }),
      ),
    } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4{Enter}');

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Good');
    });
    expect(screen.getByTestId('accent-note')).toHaveTextContent(
      /check the accents/i,
    );
    expect(screen.getByTestId('correct-answer')).toHaveTextContent('4');
  });

  it('labels your answer below the graded card', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), 'Four{Enter}');

    expect(
      await screen.findByRole('group', { name: 'Your answer' }),
    ).toHaveTextContent('Four');
  });

  it('says when the answer matched an Accepted Variant', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
      mutateAsync: vi.fn((args) =>
        Promise.resolve({
          id: 'attempt-1',
          userAnswer: args.userAnswer,
          recallGrade: 'NAILED',
          accentMismatch: false,
          matchedVariant: 'four',
        }),
      ),
    } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), 'Four{Enter}');

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
    });
    expect(screen.getByTestId('variant-note')).toHaveTextContent(
      /accepted variant .*four/i,
    );
  });

  it('says nothing about variants when the Canonical Answer matched', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4{Enter}');

    await findResult();
    expect(screen.queryByTestId('variant-note')).not.toBeInTheDocument();
  });

  it('summarises the session by grade and offers another session from the title card', async () => {
    setupMocksWithStartSession();
    const grades = ['NAILED', 'MISSED'];
    vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn((args) =>
        Promise.resolve({
          id: 'attempt',
          userAnswer: args.userAnswer,
          recallGrade: grades.shift(),
        }),
      ),
    } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    for (const answer of ['4', 'Lyon']) {
      await user.type(screen.getByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      await user.click(screen.getByRole('button', { name: /next/i }));
    }

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /session complete/i }),
      ).toBeInTheDocument();
    });
    // A column for each grade that came up, best first (#146)
    expect(summaryGrades()).toEqual(['1 Nailed it', '1 Needs review']);

    await user.click(
      screen.getByRole('button', { name: /start another session/i }),
    );
    // Back at the title card, which starts it (#93)
    await user.click(await screen.findByRole('button', { name: /test deck/i }));

    await waitFor(() => {
      expect(screen.getByText('Card 1 of 2')).toBeInTheDocument();
    });
    expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
  });

  it('says there is nothing to study when no session starts', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
      ((opts?: { onSuccess?: (data: null) => void }) =>
        ({
          mutate: vi.fn(() => opts?.onSuccess?.(null)),
        }) as unknown as ReturnType<
          typeof trpc.study.startSession.useMutation
        >) as unknown as typeof trpc.study.startSession.useMutation,
    );
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));

    expect(screen.getByText(/nothing is due right now/i)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('does not submit when answer is empty', async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.click(screen.getByRole('button', { name: /submit/i }));

    // Should still be on the same card, no result shown
    expect(screen.queryByTestId('result')).not.toBeInTheDocument();
    expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
    expect(
      vi.mocked(trpc.study.submitAnswer.useMutation).mock.results[0]?.value
        .mutateAsync,
    ).not.toHaveBeenCalled();
  });

  it('shows error state when deck query fails', () => {
    setupBasicMocks();
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    } as ReturnType<typeof trpc.deck.getById.useQuery>);

    renderStudyPage();
    expect(screen.getByText(/error loading deck/i)).toBeInTheDocument();
  });

  it('shows empty deck message when deck has no cards', () => {
    setupBasicMocks();
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: { ...mockDeck, cards: [] },
      isLoading: false,
      isError: false,
    } as ReturnType<typeof trpc.deck.getById.useQuery>);

    renderStudyPage();
    expect(screen.getByText(/this deck has no cards/i)).toBeInTheDocument();
    const addCardsLink = screen.getByRole('link', { name: /add cards/i });
    expect(addCardsLink).toHaveAttribute('href', '/decks/deck-1/cards');
  });

  it('shows loading state while deck is loading', () => {
    setupBasicMocks();
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    } as ReturnType<typeof trpc.deck.getById.useQuery>);

    renderStudyPage();
    expect(
      screen.getByRole('status', { name: /loading/i }),
    ).toBeInTheDocument();
  });

  describe('"My answer was correct"', () => {
    async function answerFirstCard(
      answer: string,
      grade: 'correct' | 'incorrect' = 'incorrect',
    ) {
      setupMocksWithStartSession(grade);
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.type(screen.getByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      return user;
    }

    const myAnswerWasCorrect = { name: 'My answer was correct' };

    it('accepts a missed answer and shows it graded again', async () => {
      const user = await answerFirstCard('four');
      expect(screen.getByTestId('result')).toHaveTextContent('Needs review');

      await user.click(screen.getByRole('button', myAnswerWasCorrect));

      expect(mockAcceptAnswer).toHaveBeenCalledWith({ attemptId: 'attempt-1' });
      await waitFor(() => {
        expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
      });
      expect(screen.getByTestId('variant-note')).toHaveTextContent('four');
      expect(
        screen.queryByRole('button', myAnswerWasCorrect),
      ).not.toBeInTheDocument();
    });

    it('counts the accepted answer in the session summary', async () => {
      const user = await answerFirstCard('four');
      await user.click(screen.getByRole('button', myAnswerWasCorrect));
      await waitFor(() => {
        expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
      });

      await user.click(screen.getByRole('button', { name: /finish session/i }));

      await screen.findByRole('heading', { name: /session complete/i });
      expect(summaryGrades()).toEqual(['1 Nailed it']);
    });

    it('is not offered after "I don\'t know"', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.click(screen.getByRole('button', { name: "I don't know" }));
      await findResult();

      expect(
        screen.queryByRole('button', myAnswerWasCorrect),
      ).not.toBeInTheDocument();
    });

    it('is not offered after an answer graded right', async () => {
      await answerFirstCard('4', 'correct');

      expect(
        screen.queryByRole('button', myAnswerWasCorrect),
      ).not.toBeInTheDocument();
    });

    it('is not offered once the card was edited after the answer', async () => {
      const user = await answerFirstCard('four');
      await user.click(screen.getByRole('button', { name: 'Edit card' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly{Enter}',
      );

      expect(
        screen.queryByRole('button', myAnswerWasCorrect),
      ).not.toBeInTheDocument();
    });

    it('says so when accepting fails, keeping the miss', async () => {
      const user = await answerFirstCard('four');
      mockAcceptAnswer.mockImplementation(() =>
        Promise.reject(new Error('Network error')),
      );

      await user.click(screen.getByRole('button', myAnswerWasCorrect));

      expect(
        await screen.findByText(/couldn't accept your answer/i),
      ).toBeInTheDocument();
      expect(screen.getByTestId('result')).toHaveTextContent('Needs review');
    });
  });

  describe("a card's answers below yours", () => {
    async function answerWithVariants(answer: string) {
      const user = await startStudyingWithVariants();
      await user.type(screen.getByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      return user;
    }

    const answersOfCard = { name: 'Answers of What is 2+2?' };

    it('sums up the answers and variants once the card is graded', async () => {
      await answerWithVariants('4');

      expect(screen.getByRole('button', answersOfCard)).toHaveTextContent(
        /4Variants: four$/,
      );
    });

    it('is captioned as the accepted answers, to edit', async () => {
      await answerWithVariants('4');

      expect(screen.getByRole('button', answersOfCard)).toHaveTextContent(
        /^Accepted answers4Variants: four$/,
      );
    });

    it('shows its edit pencil on hover and focus, and only while edit mode is off', async () => {
      const user = await answerWithVariants('4');
      const summary = screen.getByRole('button', answersOfCard);
      expectPencilOnHoverAndFocus(summary);

      await user.click(screen.getByRole('button', { name: 'Edit card' }));

      expect(summary).toBeDisabled();
      expect(summary.querySelector('svg')).toBeNull();
    });

    it("isn't there before you answer", async () => {
      await startStudyingWithVariants();

      expect(
        screen.queryByRole('button', answersOfCard),
      ).not.toBeInTheDocument();
    });

    it("turns on edit mode on the card's back when chosen", async () => {
      const user = await answerWithVariants('IV');
      await user.click(screen.getByRole('button', { name: 'Flip to front' }));

      await user.click(screen.getByRole('button', answersOfCard));

      // In edit mode, with its toggle gone
      expect(
        screen.queryByRole('button', { name: 'Edit card' }),
      ).not.toBeInTheDocument();
      expect(screen.getByLabelText('Answer 1')).toHaveValue('4');
      // The back is in view: its face is the one not inert
      expect(screen.getByLabelText('Answer 1').closest('[inert]')).toBeNull();
      // The summary stays, read only, and can't open edit mode again
      expect(screen.getByRole('button', answersOfCard)).toBeDisabled();
      expect(
        screen.queryByRole('region', answersOfCard),
      ).not.toBeInTheDocument();
    });

    it('adds a variant on the card, saved with Save, without calling the card edited or moving on', async () => {
      const user = await answerWithVariants('IV');

      await user.click(screen.getByRole('button', answersOfCard));
      await user.type(
        screen.getByLabelText('New accepted variant of 4'),
        'IV{Enter}',
      );
      expect(mockUpdateCard).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: '4', acceptedVariants: ['four', 'IV'] },
        ],
      });
      // Still on the graded card, not the next one
      expect(screen.queryByText('Capital of France?')).not.toBeInTheDocument();
      expect(screen.queryByText(/graded before/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', answersOfCard)).toHaveTextContent(
        'Variants: four, IV',
      );
    });

    it('saves added answers, saying the answer was graded before', async () => {
      const user = await answerWithVariants('IV');

      await user.click(screen.getByRole('button', answersOfCard));
      await user.click(screen.getByRole('button', { name: 'Add answer' }));
      await user.type(screen.getByLabelText('Answer 2'), 'IV');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: '4', acceptedVariants: ['four'] },
          { text: 'IV', acceptedVariants: [] },
        ],
      });
      expect(screen.queryByLabelText('Answer 1')).not.toBeInTheDocument();
      expect(screen.getByText(/graded before you edited/i)).toBeInTheDocument();
      expect(screen.getByRole('button', answersOfCard)).toHaveTextContent(
        '4, IV',
      );
    });
  });

  describe('cards with several Canonical Answers', () => {
    /** Starts studying with card-1 accepting "4" (primary) and "IV". */
    async function startWithTwoAnswers(grade: {
      recallGrade: string;
      matchedAnswer: string | null;
    }) {
      setupMocksWithStartSession();
      const [card] = mockDeck.cards;
      const twoAnswers = {
        ...card,
        canonicalAnswers: [
          { ...card.canonicalAnswers[0] },
          {
            id: 'answer-IV',
            text: 'IV',
            isPrimary: false,
            acceptedVariants: [],
          },
        ],
      };
      const session = {
        ...mockSession,
        items: [
          { ...mockSession.items[0], card: twoAnswers },
          mockSession.items[1],
        ],
      };
      vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
        ((opts?: { onSuccess?: (data: typeof session) => void }) => ({
          mutate: vi.fn(() => opts?.onSuccess?.(session)),
          mutateAsync: vi.fn(),
        })) as unknown as typeof trpc.study.startSession.useMutation,
      );
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutateAsync: vi.fn((args) =>
          Promise.resolve({
            id: 'attempt-1',
            userAnswer: args.userAnswer,
            accentMismatch: false,
            matchedVariant: null,
            ...grade,
          }),
        ),
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      return user;
    }

    /** The main answer on the graded card's back. */
    const backAnswer = () =>
      screen
        .getByTestId('correct-answer')
        .querySelector('[data-card-part="text"]');

    it('shows the answer you matched on the back, saying in the card that it was one of its answers (#150)', async () => {
      const user = await startWithTwoAnswers({
        recallGrade: 'NAILED',
        matchedAnswer: 'IV',
      });

      await user.type(screen.getByRole('textbox'), 'iv{Enter}');

      await findResult();
      expect(backAnswer()).toHaveTextContent(/^IV$/);
      const note = within(screen.getByTestId('correct-answer')).getByTestId(
        'answer-note',
      );
      expect(note).toHaveTextContent(
        'Matched “IV”, one of the card’s answers.',
      );
      expect(screen.getAllByText(/one of the card’s answers/)).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: 'Answers of What is 2+2?' }),
      ).toHaveTextContent('4, IV');
    });

    it("shows the primary answer, and doesn't call out a match with it", async () => {
      const user = await startWithTwoAnswers({
        recallGrade: 'NAILED',
        matchedAnswer: '4',
      });

      await user.type(screen.getByRole('textbox'), '4{Enter}');

      await findResult();
      expect(backAnswer()).toHaveTextContent(/^4$/);
      expect(screen.queryByText(/matched/i)).not.toBeInTheDocument();
    });

    it('shows the primary answer on a miss', async () => {
      const user = await startWithTwoAnswers({
        recallGrade: 'MISSED',
        matchedAnswer: null,
      });

      await user.type(screen.getByRole('textbox'), 'quattro{Enter}');

      await findResult();
      expect(backAnswer()).toHaveTextContent(/^4$/);
      expect(screen.queryByText(/matched/i)).not.toBeInTheDocument();
    });

    it('asks which answer "My answer was correct" makes a variant of', async () => {
      const user = await startWithTwoAnswers({
        recallGrade: 'MISSED',
        matchedAnswer: null,
      });
      await user.type(screen.getByRole('textbox'), 'quattro{Enter}');
      await findResult();

      await user.click(
        screen.getByRole('button', { name: 'My answer was correct' }),
      );
      expect(mockAcceptAnswer).not.toHaveBeenCalled();
      const picker = screen.getByRole('group', {
        name: 'Which answer is yours another way of saying?',
      });
      await user.click(within(picker).getByRole('button', { name: 'IV' }));

      expect(mockAcceptAnswer).toHaveBeenCalledWith({
        attemptId: 'attempt-1',
        canonicalAnswerId: 'answer-IV',
      });
    });

    it('lets you back out of choosing an answer', async () => {
      const user = await startWithTwoAnswers({
        recallGrade: 'MISSED',
        matchedAnswer: null,
      });
      await user.type(screen.getByRole('textbox'), 'quattro{Enter}');
      await findResult();

      await user.click(
        screen.getByRole('button', { name: 'My answer was correct' }),
      );
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(
        screen.queryByRole('group', {
          name: 'Which answer is yours another way of saying?',
        }),
      ).not.toBeInTheDocument();
      expect(mockAcceptAnswer).not.toHaveBeenCalled();
    });
  });

  describe('editing a card in place', () => {
    async function startStudying() {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      return user;
    }

    it('edits the front and answer on the card and goes on studying the edited card', async () => {
      const user = await startStudying();

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
      await user.click(screen.getByRole('button', { name: 'Edit card' }));
      // The toggle goes while editing; Cancel or Save ends it
      expect(
        screen.queryByRole('button', { name: 'Edit card' }),
      ).not.toBeInTheDocument();
      const front = screen.getByRole('textbox', { name: 'Front' });
      expect(front).toHaveValue('What is 2+2?');
      await user.clear(front);
      await user.type(front, 'What is 2+3?');
      await user.click(screen.getByRole('button', { name: 'Flip to back' }));
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), '5');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+3?',
        canonicalAnswers: [{ id: 'answer-4', text: '5', acceptedVariants: [] }],
      });
      expect(
        screen.queryByRole('textbox', { name: 'Front' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Edit card' }),
      ).toBeInTheDocument();
      expect(screen.getByText('What is 2+3?')).toBeInTheDocument();
      expect(mockInvalidateDeck).toHaveBeenCalledWith({ id: 'deck-1' });
    });

    /** Turns on edit mode, once the card has slid in. */
    async function startEditing(user: ReturnType<typeof userEvent.setup>) {
      const toggle = screen.getByRole('button', { name: 'Edit card' });
      await waitFor(() => expect(toggle).toBeEnabled());
      await user.click(toggle);
    }

    it('holds off edit mode until the card has slid in', async () => {
      await startStudying();

      // The first card is still sliding in
      expect(screen.getByRole('button', { name: 'Edit card' })).toBeDisabled();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
    });

    /** Turns on edit mode and shows the card's back, its answers. */
    async function editAnswers(user: ReturnType<typeof userEvent.setup>) {
      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Flip to back' }));
    }

    async function answerCard(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByRole('textbox', { name: '' }), '4{Enter}');
      await findResult();
    }

    it('offers no edit toggle before the session starts', () => {
      setupBasicMocks();
      renderStudyPage();

      expect(
        screen.queryByRole('button', { name: 'Edit card' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Card options' }),
      ).not.toBeInTheDocument();
    });

    it('has no card menu or Edit dialog', async () => {
      const user = await startStudying();
      await startEditing(user);

      expect(
        screen.queryByRole('button', { name: 'Card options' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('drops the edits on Cancel', async () => {
      const user = await startStudying();

      await startEditing(user);
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly',
      );
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockUpdateCard).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('textbox', { name: 'Front' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
    });

    it('drops the edits on Cancel, starting afresh next time', async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), '5');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockUpdateCard).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Answer 1')).not.toBeInTheDocument();
      await startEditing(user);
      expect(screen.getByLabelText('Answer 1')).toHaveValue('4');
    });

    it('turns on edit mode with Enter on the toggle without moving on', async () => {
      const user = await startStudying();
      await answerCard(user);

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
      screen.getByRole('button', { name: 'Edit card' }).focus();
      await user.keyboard('{Enter}');

      expect(screen.queryByText('Capital of France?')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Answer 1')).toHaveValue('4');
    });

    it("won't save a blank front or answer", async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

      await user.type(screen.getByLabelText('Answer 1'), '4');
      await user.click(screen.getByRole('button', { name: 'Flip to front' }));
      await user.clear(screen.getByRole('textbox', { name: 'Front' }));
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('adds an answer to the card', async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.click(screen.getByRole('button', { name: 'Add answer' }));
      await user.type(screen.getByLabelText('Answer 2'), 'four{Enter}');

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: '4', acceptedVariants: [] },
          { text: 'four', acceptedVariants: [] },
        ],
      });
    });

    it('keeps "||" typed into an answer as plain text', async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.type(screen.getByLabelText('Answer 1'), ' || four');

      expect(screen.getByLabelText('Answer 1')).toHaveValue('4 || four');
      expect(screen.queryByLabelText('Answer 2')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(mockUpdateCard).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalAnswers: [
            { id: 'answer-4', text: '4 || four', acceptedVariants: [] },
          ],
        }),
      );
    });

    it("explains, on the card's back, answers and variants where they are added", async () => {
      const user = await startStudying();

      await editAnswers(user);

      expect(
        screen.getByRole('button', { name: 'Add answer' }),
      ).toHaveAccessibleDescription(
        /^Answers are different correct answers, each right on its own, like 11, 13 and 17.*progress over\.$/,
      );
      expect(
        screen.getByLabelText('New accepted variant of 4'),
      ).toHaveAccessibleDescription(
        /^Variants are other ways to write one answer.*“color” for “colour”.*never reset progress\.$/,
      );
    });

    it("explains variants once, below the first answer's", async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.click(screen.getByRole('button', { name: 'Add answer' }));
      await user.type(screen.getByLabelText('Answer 2'), 'four');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Flip to back' }));

      expect(
        screen.getAllByText(/Variants are other ways to write one answer/),
      ).toHaveLength(1);
      expect(
        screen.getByLabelText('New accepted variant of four'),
      ).not.toHaveAccessibleDescription();
    });

    it('saves an edit with Enter without moving on from an answered card', async () => {
      const user = await startStudying();
      await answerCard(user);

      await startEditing(user);
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly{Enter}',
      );

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2? exactly',
        canonicalAnswers: [{ id: 'answer-4', text: '4', acceptedVariants: [] }],
      });
      // Still on the answered card, not the next one
      expect(screen.queryByText('Capital of France?')).not.toBeInTheDocument();
      expect(screen.getByTestId('correct-answer')).toHaveTextContent(
        'What is 2+2? exactly',
      );
    });

    it('edits the answers of an answered card on its back', async () => {
      const user = await startStudying();
      await answerCard(user);
      expect(screen.queryByText(/graded before/i)).not.toBeInTheDocument();

      // An answered card shows its back already
      await startEditing(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), 'four{Enter}');

      expect(screen.getByTestId('correct-answer')).toHaveTextContent('four');
      expect(
        screen.getByText(
          "Graded before you edited this card. It doesn't count toward the card's progress.",
        ),
      ).toBeInTheDocument();
    });

    it('calls the card edited when its save says that reset its progress', async () => {
      mockCardMutations({ progressReset: true });
      const user = await startStudying();
      await answerCard(user);

      await startEditing(user);
      await user.type(
        screen.getByLabelText('New accepted variant of 4'),
        'IV{Enter}',
      );
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(screen.getByText(/graded before you edited/i)).toBeInTheDocument();
    });

    it("doesn't call the card edited when its save says nothing was reset", async () => {
      mockCardMutations({ progressReset: false });
      const user = await startStudying();
      await answerCard(user);

      await startEditing(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), 'four{Enter}');

      expect(screen.getByTestId('correct-answer')).toHaveTextContent('four');
      expect(
        screen.queryByText(/graded before you edited/i),
      ).not.toBeInTheDocument();
    });

    it("doesn't call the card edited when only its primary answer changes", async () => {
      const user = await startStudying();
      await answerCard(user);

      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Add answer' }));
      await user.type(screen.getByLabelText('Answer 2'), 'four');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      // Now "4" and "four"; make "four" the primary
      mockUpdateCard.mockClear();
      await startEditing(user);
      await user.click(
        screen.getByRole('radio', { name: 'Answer 2 is primary' }),
      );
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalAnswers: [
            { id: 'answer-new-1', text: 'four', acceptedVariants: [] },
            { id: 'answer-4', text: '4', acceptedVariants: [] },
          ],
        }),
      );
      expect(screen.getByTestId('correct-answer')).toHaveTextContent('four');
    });

    it("adds and removes the answer's Accepted Variants, saved with Save, without saying the card was edited", async () => {
      const user = await startStudyingWithVariants();
      await user.type(screen.getByRole('textbox'), 'four{Enter}');
      await findResult();

      await startEditing(user);
      const variants = screen.getByRole('list', {
        name: 'Accepted variants of 4',
      });
      expect(within(variants).getByText('four')).toBeInTheDocument();

      await user.type(
        screen.getByLabelText('New accepted variant of 4'),
        ' IV {Enter}',
      );
      expect(within(variants).getByText('IV')).toBeInTheDocument();
      expect(screen.getByLabelText('New accepted variant of 4')).toHaveValue(
        '',
      );
      await user.click(
        within(variants).getByRole('button', { name: 'Remove four' }),
      );
      expect(within(variants).queryByText('four')).not.toBeInTheDocument();
      expect(mockUpdateCard).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: '4', acceptedVariants: ['IV'] },
        ],
      });
      expect(mockInvalidateCards).toHaveBeenCalledWith({ deckId: 'deck-1' });
      expect(screen.queryByText(/graded before/i)).not.toBeInTheDocument();
    });

    it('drops variant changes on Cancel', async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.click(screen.getByRole('button', { name: 'Remove four' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockUpdateCard).not.toHaveBeenCalled();
      await editAnswers(user);
      expect(
        screen.getByRole('list', { name: 'Accepted variants of 4' }),
      ).toHaveTextContent('four');
    });

    it('leaves edit mode without saving when nothing changed', async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Answer 1')).not.toBeInTheDocument();
    });

    it('adds a typed variant not yet added on Save', async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.type(screen.getByLabelText('New accepted variant of 4'), 'IV');

      expect(screen.queryByText(/not added yet/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(mockUpdateCard).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalAnswers: [
            { id: 'answer-4', text: '4', acceptedVariants: ['four', 'IV'] },
          ],
        }),
      );
    });

    it('gives a newly added answer variants', async () => {
      const user = await startStudying();

      await editAnswers(user);
      await user.click(screen.getByRole('button', { name: 'Add answer' }));
      await user.type(screen.getByLabelText('Answer 2'), 'four');
      await user.type(
        screen.getByLabelText('New accepted variant of four'),
        'quattro{Enter}',
      );
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalAnswers: [
            { id: 'answer-4', text: '4', acceptedVariants: [] },
            { text: 'four', acceptedVariants: ['quattro'] },
          ],
        }),
      );
    });

    it("keeps a retyped answer's variants, to remove those that no longer fit", async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), 'IV');

      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Remove four' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: 'IV', acceptedVariants: [] },
        ],
      });
      expect(screen.queryByLabelText('Answer 1')).not.toBeInTheDocument();
    });

    it('flags a variant that is now one of the answers, holding off Save', async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.clear(screen.getByLabelText('Answer 1'));
      await user.type(screen.getByLabelText('Answer 1'), 'Four');

      expect(screen.getByText(/same as an answer/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Remove four' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: 'Four', acceptedVariants: [] },
        ],
      });
    });

    it('keeps the ticked variants of a retyped answer', async () => {
      const user = await startStudyingWithVariants();

      await editAnswers(user);
      await user.type(screen.getByLabelText('Answer 1'), ' exactly{Enter}');

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2?',
        canonicalAnswers: [
          { id: 'answer-4', text: '4 exactly', acceptedVariants: ['four'] },
        ],
      });
    });

    it('keeps the variants when only the front changes', async () => {
      const user = await startStudyingWithVariants();

      await startEditing(user);
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly',
      );

      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2? exactly',
        canonicalAnswers: [
          { id: 'answer-4', text: '4', acceptedVariants: ['four'] },
        ],
      });
    });

    it('deletes the card from edit mode once confirmed and moves on to the next', async () => {
      const user = await startStudying();

      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Delete' }));
      const dialog = screen.getByRole('alertdialog');
      expect(mockDeleteCard).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      expect(mockDeleteCard).toHaveBeenCalledWith({ cardId: 'card-1' });
      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      expect(screen.getByText('Card 1 of 1')).toBeInTheDocument();
    });

    /** Answers the first card, moves on, then goes Back to review it. */
    async function reviewFirstCard(user: ReturnType<typeof userEvent.setup>) {
      await answerCard(user);
      await user.click(screen.getByRole('button', { name: /next/i }));
      await screen.findByText('Capital of France?');
      await user.click(screen.getByRole('button', { name: /previous/i }));
      await waitFor(() =>
        expect(
          screen.queryByText('Capital of France?'),
        ).not.toBeInTheDocument(),
      );
    }

    it('edits a card reviewed with Back', async () => {
      const user = await startStudying();
      await reviewFirstCard(user);

      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Flip to front' }));
      expect(screen.getByRole('textbox', { name: 'Front' })).toHaveValue(
        'What is 2+2?',
      );
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly{Enter}',
      );

      expect(mockUpdateCard).toHaveBeenCalledWith({
        cardId: 'card-1',
        front: 'What is 2+2? exactly',
        canonicalAnswers: [{ id: 'answer-4', text: '4', acceptedVariants: [] }],
      });
      // Back on the card's front, as edit mode left it
      await user.click(screen.getByRole('button', { name: 'Flip to back' }));
      expect(screen.getByTestId('correct-answer')).toHaveTextContent(
        'What is 2+2? exactly',
      );
      expect(
        screen.getByText(
          "Graded before you edited this card. It doesn't count toward the card's progress.",
        ),
      ).toBeInTheDocument();
    });

    it('marks the card in play known from edit mode and moves on to the next', async () => {
      const user = await startStudying();

      await startEditing(user);
      await user.click(screen.getByRole('button', { name: 'Mark known' }));

      expect(mockMarkKnown).toHaveBeenCalledWith({
        cardIds: ['card-1'],
        directions: ['FORWARD'],
      });
      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      expect(screen.getByText('Card 1 of 1')).toBeInTheDocument();
    });

    it('marks an answered card known from below its grade, keeping it in the session', async () => {
      const user = await startStudying();
      await answerCard(user);

      await user.click(screen.getByRole('button', { name: 'Mark known' }));

      expect(mockMarkKnown).toHaveBeenCalledWith({
        cardIds: ['card-1'],
        directions: ['FORWARD'],
      });
      expect(screen.getByText('Marked known')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Mark known' }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('result')).toBeInTheDocument();
    });

    it('says when the answered card was already known', async () => {
      const user = await startStudying();
      vi.mocked(trpc.card.markKnown.useMutation).mockImplementation(((
        opts?: MarkKnownOptions,
      ) => ({
        mutate: (input: { cardIds: string[] }) =>
          opts?.onSuccess?.(
            { markedCount: 0 } as never,
            input as never,
            undefined,
            {} as never,
          ),
        isPending: false,
      })) as unknown as typeof trpc.card.markKnown.useMutation);
      await answerCard(user);

      await user.click(screen.getByRole('button', { name: 'Mark known' }));

      expect(screen.getByText('Already known')).toBeInTheDocument();
    });

    it("doesn't offer Mark known on a card already known, below its grade or in edit mode", async () => {
      mockCardHistory(() => ({
        ...historyOfCardOne(),
        progress: { lifecycleState: 'REINFORCING', dueAt: null, isKnown: true },
      }));
      const user = await startStudying();
      await answerCard(user);

      expect(screen.getByTestId('result')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Mark known' }),
      ).not.toBeInTheDocument();
      await startEditing(user);
      expect(
        screen.getByRole('button', { name: 'History' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Mark known' }),
      ).not.toBeInTheDocument();
    });

    it("doesn't offer Mark known below the card before it's answered", async () => {
      await startStudying();

      expect(
        screen.queryByRole('button', { name: 'Mark known' }),
      ).not.toBeInTheDocument();
    });

    it("opens the card's version history from edit mode", async () => {
      const user = await startStudying();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
      await user.click(screen.getByRole('button', { name: 'Edit card' }));

      await user.click(screen.getByRole('button', { name: 'History' }));

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Card history')).toBeInTheDocument();
      expect(
        within(dialog).getByRole('group', { name: 'Version 1' }),
      ).toBeInTheDocument();
    });

    it('goes on studying the restored card after a restore from edit mode', async () => {
      const user = await startStudying();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
      await user.click(screen.getByRole('button', { name: 'Edit card' }));
      await user.click(screen.getByRole('button', { name: 'History' }));

      await user.click(
        within(screen.getByRole('group', { name: 'Version 1' })).getByRole(
          'button',
          { name: 'Restore' },
        ),
      );
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Restore',
        }),
      );

      expect(mockRestoreVersion).toHaveBeenCalledWith({
        cardId: 'card-1',
        versionId: 'version-1',
      });
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole('textbox', { name: 'Front' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('What is two plus two?')).toBeInTheDocument();
    });
  });

  describe("a card's history below it", () => {
    const historyRegion = { name: 'Your history with this card' };

    async function answerFirstCard(
      answer = '4',
      grade: 'correct' | 'incorrect' = 'correct',
    ) {
      setupMocksWithStartSession(grade);
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.type(screen.getByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      return user;
    }

    /** Opens the version picker and lists its options. */
    async function openPicker(
      user: ReturnType<typeof userEvent.setup>,
      history: HTMLElement,
    ) {
      await user.click(
        within(history).getByRole('combobox', { name: 'Card version' }),
      );
      return screen.getAllByRole('option').map((option) => option.textContent);
    }

    it("isn't there before you answer", async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(
        screen.queryByRole('region', historyRegion),
      ).not.toBeInTheDocument();
    });

    it("shows the current version's answers, how many were right, the card's state and next review", async () => {
      await answerFirstCard();

      const history = screen.getByRole('region', historyRegion);
      expect(trpc.card.history.useQuery).toHaveBeenCalledWith(
        { cardId: 'card-1', direction: 'FORWARD' },
        expect.anything(),
      );
      expect(history).toHaveTextContent('Answered 3 times · 2 right');
      expect(history).toHaveTextContent(
        'Still learning · Next review in 2 days',
      );
      const answers = within(history).getAllByRole('listitem');
      expect(answers.map((item) => item.textContent)).toEqual([
        '4Nailed itOct 24',
        "I don't knowNeeds reviewOct 22",
        'fourNailed itOct 21',
      ]);
      expect(history).not.toHaveTextContent(/mastery/i);
    });

    it('labels a card graduated from Learning as Reinforcing', async () => {
      mockCardHistory(() => ({
        ...historyOfCardOne(),
        progress: {
          lifecycleState: 'REINFORCING',
          isKnown: false,
          dueAt: new Date(Date.now() + 2 * DAY + 60 * 60 * 1000).toISOString(),
        },
      }));
      await answerFirstCard();

      expect(screen.getByRole('region', historyRegion)).toHaveTextContent(
        'Reinforcing · Next review in 2 days',
      );
    });

    it('shows the five most recent answers to the current version', async () => {
      const many = historyOfCardOne();
      const attempts = Array.from({ length: 7 }, (_, i) => ({
        id: `attempt-${i}`,
        userAnswer: `answer ${i}`,
        recallGrade: 'MISSED',
        createdAt: '2026-10-24T12:00:00.000Z',
      }));
      many.versions[0] = {
        ...many.versions[0],
        attempts,
        answeredCount: 7,
        rightCount: 0,
      };
      mockCardHistory(() => many);
      await answerFirstCard();

      const history = screen.getByRole('region', historyRegion);
      expect(within(history).getAllByRole('listitem')).toHaveLength(5);
      expect(history).toHaveTextContent('Answered 7 times · 0 right');
    });

    it('lists the versions by number in a picker; choosing one shows its front, answers and answers given', async () => {
      const user = await answerFirstCard();
      const history = screen.getByRole('region', historyRegion);
      expect(
        within(history).getByRole('combobox', { name: 'Card version' }),
      ).toHaveTextContent('Version 2 (current)');

      expect(await openPicker(user, history)).toEqual([
        'Version 2 (current)',
        'Version 1',
      ]);
      await user.click(screen.getByRole('option', { name: 'Version 1' }));

      const version = within(history).getByRole('group', {
        name: 'Version 1',
      });
      expect(version).toHaveTextContent(
        /^What is two plus two\?4Variants: IVfour$/,
      );
      expect(history).toHaveTextContent('Answered 1 time · 0 right');
      expect(
        within(history)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['fiveNeeds reviewOct 2']);
      // An earlier version has no progress of its own
      expect(history).not.toHaveTextContent('Still learning');
    });

    it("says when an earlier version's variants weren't recorded", async () => {
      const history = historyOfCardOne();
      history.versions[1].acceptedVariants = null;
      mockCardHistory(() => history);
      const user = await answerFirstCard();
      const region = screen.getByRole('region', historyRegion);

      await openPicker(user, region);
      await user.click(screen.getByRole('option', { name: 'Version 1' }));

      expect(
        within(region).getByRole('group', { name: 'Version 1' }),
      ).toHaveTextContent(
        /^What is two plus two\?4fourVariants weren’t recorded for this version\.$/,
      );
    });

    it('shows no version block for the current version', async () => {
      await answerFirstCard();

      expect(
        within(screen.getByRole('region', historyRegion)).queryByRole('group'),
      ).not.toBeInTheDocument();
    });

    it('puts answers with no recorded version before the first version recorded', async () => {
      const history = historyOfCardOne();
      history.versions = history.versions.slice(0, 1);
      history.unversioned = {
        attempts: [
          {
            id: 'attempt-old',
            userAnswer: 'three',
            recallGrade: 'MISSED',
            createdAt: '2026-09-01T12:00:00.000Z',
          },
        ],
        answeredCount: 1,
        rightCount: 0,
      };
      mockCardHistory(() => history);
      const user = await answerFirstCard();
      const region = screen.getByRole('region', historyRegion);

      expect(await openPicker(user, region)).toEqual([
        'Version 2 (current)',
        'Before version 2',
      ]);
      await user.click(
        screen.getByRole('option', { name: 'Before version 2' }),
      );

      expect(region).toHaveTextContent('Answered 1 time · 0 right');
      expect(
        within(region)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['threeNeeds reviewSep 1']);
    });

    it('has no picker when the card has only its current version', async () => {
      const history = historyOfCardOne();
      history.versions = history.versions.slice(0, 1);
      mockCardHistory(() => history);
      await answerFirstCard();

      expect(
        within(screen.getByRole('region', historyRegion)).queryByRole(
          'combobox',
        ),
      ).not.toBeInTheDocument();
    });

    it('is shown for a card reviewed with Back', async () => {
      const user = await answerFirstCard();
      await user.click(screen.getByRole('button', { name: /next/i }));
      await screen.findByText('Capital of France?');
      expect(
        screen.queryByRole('region', historyRegion),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /previous/i }));

      expect(
        await screen.findByRole('region', historyRegion),
      ).toHaveTextContent('Answered 3 times · 2 right');
    });

    it('refreshes once "My answer was correct" regrades the answer', async () => {
      const user = await answerFirstCard('IV', 'incorrect');

      await user.click(
        screen.getByRole('button', { name: 'My answer was correct' }),
      );

      await waitFor(() =>
        expect(mockInvalidateHistory).toHaveBeenCalledWith({
          cardId: 'card-1',
        }),
      );
    });

    it('refreshes once an edit to the card is saved', async () => {
      const user = await answerFirstCard();

      await user.click(screen.getByRole('button', { name: 'Edit card' }));
      await user.click(screen.getByRole('button', { name: 'Flip to front' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Front' }),
        ' exactly{Enter}',
      );

      expect(mockInvalidateHistory).toHaveBeenCalledWith({ cardId: 'card-1' });
    });
  });

  describe('review navigation', () => {
    async function startAndAnswerCard(
      user: ReturnType<typeof userEvent.setup>,
      answer: string,
    ) {
      await user.type(screen.getByRole('textbox'), answer);
      await user.click(screen.getByRole('button', { name: /submit/i }));
      await findResult();
    }

    async function advanceToNextCard(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: /next/i }));
      await waitFor(() => {
        expect(screen.getByRole('textbox')).toBeInTheDocument();
      });
    }

    it('navigates back from answering phase to review previous card', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      // Answer card 1 and advance to card 2
      await startAndAnswerCard(user, '4');
      await advanceToNextCard(user);
      expect(screen.getByText('Capital of France?')).toBeInTheDocument();

      // Back button should be enabled — click it to review card 1
      const backButton = screen.getByRole('button', { name: /previous/i });
      expect(backButton).not.toBeDisabled();
      await user.click(backButton);

      // Should see card 1's result in review mode
      await waitFor(() => {
        const answerArea = screen.getByTestId('correct-answer');
        expect(answerArea).toHaveTextContent('What is 2+2?');
        expect(answerArea).toHaveTextContent('4');
      });
    });

    it('shows title card when backing past first history entry', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      // Answer card 1 and stay on result
      await startAndAnswerCard(user, '4');

      // Back from result with only 1 history entry goes to title card (reviewIndex: -1)
      await user.click(screen.getByRole('button', { name: /previous/i }));

      // Title card should show deck name and card count
      await waitFor(() => {
        expect(
          screen.getByText(`${mockDeck.cards.length} cards`),
        ).toBeInTheDocument();
      });
      // Previous button should be hidden on title card
      expect(
        screen.queryByRole('button', { name: /previous/i }),
      ).not.toBeInTheDocument();
    });
  });

  describe('swiping the card', () => {
    /** A touch drag from the middle of `element` by `dx`, `dy`. */
    function swipe(element: Element, dx: number, dy = 0) {
      fireEvent.touchStart(element, {
        touches: [{ clientX: 200, clientY: 300 }],
      });
      fireEvent.touchEnd(element, {
        changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }],
      });
    }

    async function answerFirstCard(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.type(screen.getByRole('textbox'), '4');
      await user.click(screen.getByRole('button', { name: /submit/i }));
      await findResult();
    }

    it('starts the session with a swipe left on the title card', async () => {
      setupMocksWithStartSession();
      renderStudyPage();

      swipe(screen.getByRole('button', { name: /test deck/i }), -120);

      await waitFor(() =>
        expect(screen.getByRole('textbox')).toBeInTheDocument(),
      );
    });

    it('moves to the next card with a swipe left once answered, and back with a swipe right', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await answerFirstCard(user);

      swipe(screen.getAllByText('What is 2+2?')[0], -120);
      await waitFor(() =>
        expect(screen.getByText('Capital of France?')).toBeInTheDocument(),
      );

      swipe(screen.getAllByText('Capital of France?')[0], 120);
      await waitFor(() =>
        expect(screen.getByTestId('correct-answer')).toHaveTextContent(
          'What is 2+2?',
        ),
      );
    });

    it("doesn't move on while the card waits for an answer", async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await waitFor(() =>
        expect(screen.getByRole('textbox')).toBeInTheDocument(),
      );

      swipe(screen.getAllByText('What is 2+2?')[0], -120);

      expect(screen.getByRole('textbox')).toBeInTheDocument();
      expect(screen.queryByTestId('result')).not.toBeInTheDocument();
    });

    it('has nothing to go back to from the title card', () => {
      setupMocksWithStartSession();
      renderStudyPage();

      swipe(screen.getByRole('button', { name: /test deck/i }), 120);

      expect(
        screen.getByRole('button', { name: /test deck/i }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('ignores a short drag, a mostly vertical one, and one that starts on a button', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await answerFirstCard(user);

      swipe(screen.getAllByText('What is 2+2?')[0], -30);
      swipe(screen.getAllByText('What is 2+2?')[0], -80, -200);
      swipe(screen.getByRole('button', { name: 'Edit card' }), -120);

      expect(screen.getByTestId('result')).toBeInTheDocument();
      expect(screen.queryByText('Capital of France?')).not.toBeInTheDocument();
    });

    it("doesn't swipe while the card is being edited", async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await answerFirstCard(user);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );
      await user.click(screen.getByRole('button', { name: 'Edit card' }));

      swipe(
        screen.getByRole('button', { name: /cancel/i }).parentElement!,
        -120,
      );

      expect(screen.queryByText('Capital of France?')).not.toBeInTheDocument();
    });
  });

  describe('card flip', () => {
    it('shows flip button after submitting an answer', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      // No flip button during answering phase
      expect(
        screen.queryByRole('button', { name: /flip to back/i }),
      ).not.toBeInTheDocument();

      // Submit an answer
      await user.type(screen.getByRole('textbox'), '4');
      await user.click(screen.getByRole('button', { name: /submit/i }));

      await findResult();

      // Flip button should now be visible on the back face
      expect(
        screen.getByRole('button', { name: /flip to front/i }),
      ).toBeInTheDocument();
    });

    it('toggles between front and back when flip button is clicked', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.type(screen.getByRole('textbox'), '4');
      await user.click(screen.getByRole('button', { name: /submit/i }));

      await findResult();
      // Once the card has slid in: it's drawn again as the slide ends, so a
      // click on the sliding card's button can be lost
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
      );

      // Initially showing back (result) — flip to front should show the question
      await user.click(screen.getByRole('button', { name: /flip to front/i }));

      // After flipping to front, the "flip to back" button should appear
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /flip to back/i }),
        ).toBeInTheDocument();
      });

      // Flip back to the result side
      await user.click(screen.getByRole('button', { name: /flip to back/i }));
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /flip to front/i }),
        ).toBeInTheDocument();
      });
    });
  });

  describe('choosing a session type', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    const sessionTypes = () =>
      within(screen.getByRole('group', { name: 'Session length' }));

    it('offers Quick, Standard and Deep with their sizes, Standard chosen to start', () => {
      setupMocksWithStartSession();
      renderStudyPage();

      const quick = sessionTypes().getByRole('button', { name: /quick/i });
      const standard = sessionTypes().getByRole('button', {
        name: /standard/i,
      });
      const deep = sessionTypes().getByRole('button', { name: /deep/i });
      expect(quick).toHaveTextContent('Quick5–12 cards');
      expect(standard).toHaveTextContent('Standard10–25 cards');
      expect(deep).toHaveTextContent('Deep20–50 cards');
      expect(standard).toHaveAttribute('aria-pressed', 'true');
      expect(quick).toHaveAttribute('aria-pressed', 'false');
      expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
        {
          deckId: 'deck-1',
          sessionType: 'STANDARD',
          studyMode: 'STUDY',
          direction: 'FORWARD',
        },
        expect.anything(),
      );
    });

    it('previews and starts the session type chosen', async () => {
      const start = vi.fn();
      setupMocksWithStartSession();
      vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
        mutate: start,
      } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(sessionTypes().getByRole('button', { name: /quick/i }));
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(
        sessionTypes().getByRole('button', { name: /quick/i }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
        {
          deckId: 'deck-1',
          sessionType: 'QUICK',
          studyMode: 'STUDY',
          direction: 'FORWARD',
        },
        expect.anything(),
      );
      expect(start).toHaveBeenCalledWith({
        deckId: 'deck-1',
        sessionType: 'QUICK',
        studyMode: 'STUDY',
        direction: 'FORWARD',
      });
    });

    const modes = () =>
      within(screen.getByRole('group', { name: 'Study mode' }));

    it('offers Study, Drill weakest and Cram beside it, Study chosen to start', () => {
      setupMocksWithStartSession();
      renderStudyPage();

      const study = modes().getByRole('button', { name: /study/i });
      const drill = modes().getByRole('button', { name: /drill weakest/i });
      const cram = modes().getByRole('button', { name: /cram/i });
      expect(study).toHaveTextContent('StudyA balanced mix');
      expect(drill).toHaveTextContent('Drill weakestShaky cards, no new');
      expect(cram).toHaveTextContent('CramMore new, reviews early');
      expect(study).toHaveAttribute('aria-pressed', 'true');
      expect(drill).toHaveAttribute('aria-pressed', 'false');
    });

    it('previews and starts the mode chosen', async () => {
      const start = vi.fn();
      setupMocksWithStartSession();
      vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
        mutate: start,
      } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(modes().getByRole('button', { name: /drill weakest/i }));
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
        {
          deckId: 'deck-1',
          sessionType: 'STANDARD',
          studyMode: 'DRILL_WEAKEST',
          direction: 'FORWARD',
        },
        expect.anything(),
      );
      expect(start).toHaveBeenCalledWith({
        deckId: 'deck-1',
        sessionType: 'STANDARD',
        studyMode: 'DRILL_WEAKEST',
        direction: 'FORWARD',
      });
    });

    describe('the Cram Date (#87)', () => {
      const today = new Date().toISOString().slice(0, 10);
      const update = vi.fn();
      const cramDate = () => screen.getByLabelText('Cram until');

      /** The title card of a deck with this Cram Date, Cram chosen. */
      async function renderCram(
        cramUntil: string | null = null,
        cramPace: QueuePreview['cramPace'] = null,
        { isPlaceholderData = false } = {},
      ) {
        update.mockReset();
        setupMocksWithStartSession();
        mockQueuePreview(
          {
            sessionSize: 12,
            dueCount: 0,
            newCount: 40,
            nextDueAt: null,
            cramPace,
          },
          { isPlaceholderData },
        );
        vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
          data: { ...mockDeck, cramUntil },
          isLoading: false,
          isError: false,
        } as unknown as ReturnType<typeof trpc.deck.getById.useQuery>);
        vi.mocked(trpc.deck.update.useMutation).mockImplementation(((opts?: {
          onSuccess?: () => void;
        }) => ({
          mutate: (input: unknown) => {
            update(input);
            opts?.onSuccess?.();
          },
          isError: false,
        })) as unknown as typeof trpc.deck.update.useMutation);
        const user = userEvent.setup();
        renderStudyPage();
        await user.click(modes().getByRole('button', { name: /cram/i }));
        return user;
      }

      it('offers the date only when Cram is chosen', async () => {
        const user = await renderCram();

        expect(cramDate()).toHaveValue('');
        await user.click(modes().getByRole('button', { name: /^study/i }));

        expect(screen.queryByLabelText('Cram until')).not.toBeInTheDocument();
      });

      const aboutDate = () =>
        screen.getByRole('button', { name: 'About Cram until' });

      it('keeps what a date does behind an info button', async () => {
        await renderCram();

        expect(aboutDate()).toBeInTheDocument();
        expect(
          screen.queryByText(/Cram paces reviews/),
        ).not.toBeInTheDocument();
      });

      it('says what a date would do on hovering the info button', async () => {
        const user = await renderCram();

        await user.hover(aboutDate());

        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          'Optional: the day you need to know this deck by. Cram paces reviews and new cards toward it.',
        );
      });

      it('says what the date is doing once set', async () => {
        const user = await renderCram('2099-12-14T00:00:00.000Z');

        await user.hover(aboutDate());

        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          'Reviews come back sooner as 14 Dec nears, and new cards are paced to reach it. Only Cram uses this date.',
        );
      });

      it('opens on a tap too, which has no hover', async () => {
        await renderCram();

        fireEvent.click(aboutDate());

        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          'Optional: the day you need to know this deck by.',
        );
      });

      it("shows the deck's date, from today on", async () => {
        await renderCram('2099-12-14T00:00:00.000Z');

        expect(cramDate()).toHaveValue('2099-12-14');
        expect(cramDate()).toHaveAttribute('min', today);
      });

      it('saves a date on the deck, and counts the title card again', async () => {
        await renderCram();

        fireEvent.change(cramDate(), { target: { value: '2099-12-14' } });

        expect(update).toHaveBeenCalledWith({
          id: 'deck-1',
          cramUntil: '2099-12-14',
        });
        expect(mockInvalidateDeck).toHaveBeenCalled();
        expect(mockInvalidateQueuePreview).toHaveBeenCalled();
      });

      it('saves nothing for a date not yet whole, or already past', async () => {
        await renderCram('2099-12-14T00:00:00.000Z');

        // As a year being typed reads
        fireEvent.change(cramDate(), { target: { value: '0002-12-14' } });
        fireEvent.change(cramDate(), { target: { value: '' } });

        expect(update).not.toHaveBeenCalled();
      });

      it('goes back to the date on leaving a date not yet whole', async () => {
        await renderCram('2099-12-14T00:00:00.000Z');

        fireEvent.change(cramDate(), { target: { value: '' } });
        expect(cramDate()).toHaveValue('');
        fireEvent.blur(cramDate());

        expect(cramDate()).toHaveValue('2099-12-14');
      });

      it('says so when the date fails to save, in place of the pace', async () => {
        await renderCram('2099-12-14T00:00:00.000Z', {
          newPerDay: 12,
          inSession: 12,
        });
        vi.mocked(trpc.deck.update.useMutation).mockReturnValue({
          mutate: update,
          isError: true,
        } as unknown as ReturnType<typeof trpc.deck.update.useMutation>);

        await userEvent.click(
          modes().getByRole('button', { name: /drill weakest/i }),
        );
        await userEvent.click(modes().getByRole('button', { name: /cram/i }));

        expect(screen.getByRole('alert')).toHaveTextContent(
          "Couldn't save the date. Please try again.",
        );
        expect(screen.queryByText(/new cards? a day/)).not.toBeInTheDocument();
      });

      it('clears the date', async () => {
        const user = await renderCram('2099-12-14T00:00:00.000Z');

        await user.click(screen.getByRole('button', { name: 'Clear date' }));

        expect(update).toHaveBeenCalledWith({
          id: 'deck-1',
          cramUntil: null,
        });
      });

      it('drops a date being typed when cleared, with focus still in the field', async () => {
        await renderCram('2099-12-14T00:00:00.000Z');

        fireEvent.change(cramDate(), { target: { value: '2099-12-15' } });
        // No blur, as a tap on a touch screen may not move focus
        fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));

        expect(cramDate()).toHaveValue('2099-12-14');
      });

      it('has nothing to clear without a date', async () => {
        await renderCram();

        expect(
          screen.queryByRole('button', { name: 'Clear date' }),
        ).not.toBeInTheDocument();
      });

      it('says how many new cards a day see them all by the date', async () => {
        await renderCram('2099-12-14T00:00:00.000Z', {
          newPerDay: 12,
          inSession: 12,
        });

        expect(
          screen.getByText('12 new cards a day to see them all by 14 Dec'),
        ).toBeInTheDocument();
      });

      it('keeps the pace, marked busy, while the options chosen load theirs', async () => {
        await renderCram(
          '2099-12-14T00:00:00.000Z',
          { newPerDay: 12, inSession: 12 },
          { isPlaceholderData: true },
        );

        const pace = screen.getByText(
          '12 new cards a day to see them all by 14 Dec',
        );
        expect(pace).toHaveAttribute('aria-busy', 'true');
        expect(pace).toHaveClass('opacity-60');
      });

      it('says when the session holds fewer than the date needs', async () => {
        await renderCram('2099-12-14T00:00:00.000Z', {
          newPerDay: 20,
          inSession: 12,
        });

        expect(
          screen.getByText(
            '20 new cards a day to see them all by 14 Dec; this session takes 12',
          ),
        ).toBeInTheDocument();
      });

      it('says nothing of pace with no new cards left', async () => {
        await renderCram('2099-12-14T00:00:00.000Z', {
          newPerDay: 0,
          inSession: 0,
        });

        expect(screen.queryByText(/new cards? a day/)).not.toBeInTheDocument();
      });

      it("doesn't start a session on Enter in the date", async () => {
        const start = vi.fn();
        const user = await renderCram();
        vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
          mutate: start,
        } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);

        cramDate().focus();
        await user.keyboard('{Enter}');

        expect(start).not.toHaveBeenCalled();
      });
    });

    it('opens at Standard each time, whatever length was chosen before', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      const { unmount } = renderStudyPage();
      await user.click(sessionTypes().getByRole('button', { name: /quick/i }));
      unmount();

      renderStudyPage();

      expect(
        sessionTypes().getByRole('button', { name: /standard/i }),
      ).toHaveAttribute('aria-pressed', 'true');
    });

    it("says when a mode has nothing to study, and doesn't start it, so another can be chosen", async () => {
      const start = vi.fn();
      setupMocksWithStartSession();
      vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
        mutate: start,
      } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);
      mockQueuePreview({
        sessionSize: 0,
        dueCount: 0,
        newCount: 2,
        nextDueAt: null,
      });
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(modes().getByRole('button', { name: /drill weakest/i }));

      await user.keyboard('{Enter}');

      expect(
        screen.queryByRole('button', { name: /test deck/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText('Nothing to drill · 2 in deck'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      expect(start).not.toHaveBeenCalled();
      expect(modes().getByRole('button', { name: /study/i })).toBeVisible();
    });

    it('remembers the mode chosen', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      const { unmount } = renderStudyPage();
      await user.click(modes().getByRole('button', { name: /cram/i }));
      unmount();

      renderStudyPage();

      expect(modes().getByRole('button', { name: /cram/i })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('is not offered once a session has started, or while one can be resumed', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      const { unmount } = renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      expect(
        screen.queryByRole('group', { name: 'Session length' }),
      ).not.toBeInTheDocument();
      unmount();

      mockActiveSession({ id: 'session-1', items: mockSession.items });
      renderStudyPage();

      expect(
        screen.queryByRole('group', { name: 'Session length' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('an unfinished session', () => {
    // Card 1 answered, card 2 still to come
    const unfinished = {
      id: 'session-1',
      items: [
        {
          ...mockSession.items[0],
          status: 'COMPLETED',
          isRetry: false,
          attempts: [
            { id: 'attempt-1', userAnswer: '4', recallGrade: 'NAILED' },
          ],
        },
        {
          ...mockSession.items[1],
          status: 'PENDING',
          isRetry: false,
          attempts: [],
        },
      ],
    };

    it('offers to resume it, saying how far it got', () => {
      setupMocksWithStartSession();
      mockActiveSession(unfinished);
      renderStudyPage();

      expect(screen.getByText('Resume session?')).toBeInTheDocument();
      expect(screen.getByText('1 of 2 answered')).toBeInTheDocument();
    });

    it('resumes from the next card still to answer', async () => {
      setupMocksWithStartSession();
      mockActiveSession(unfinished);
      vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
        ((opts?: { onSuccess?: (data: typeof unfinished) => void }) => ({
          mutate: vi.fn(() => opts?.onSuccess?.(unfinished)),
        })) as unknown as typeof trpc.study.startSession.useMutation,
      );
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(await screen.findByText('Card 2 of 2')).toBeInTheDocument();
      expect(screen.getByText('Capital of France?')).toBeInTheDocument();
      // The answer given before is there to look back on
      await user.click(screen.getByRole('button', { name: /previous/i }));
      expect(await findResult()).toHaveTextContent('Nailed it');
    });

    it('abandons it on request, offering a new session instead', async () => {
      setupMocksWithStartSession();
      mockActiveSession(unfinished);
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: 'Abandon session' }));

      expect(mockAbandonSession).toHaveBeenCalledWith({ id: 'session-1' });
      expect(mockInvalidateActiveSession).toHaveBeenCalled();
      expect(mockInvalidateQueuePreview).toHaveBeenCalled();
    });

    /** Starting resumes the given session. */
    function startResumes(session: unknown) {
      vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
        ((opts?: { onSuccess?: (data: unknown) => void }) => ({
          mutate: vi.fn(() => opts?.onSuccess?.(session)),
        })) as unknown as typeof trpc.study.startSession.useMutation,
      );
    }

    it('resumes past a card marked known, at the Retries after the cards', async () => {
      // Card 1 missed, card 2 marked known, card 1's Retry to come
      const withRetry = {
        id: 'session-1',
        items: [
          {
            ...unfinished.items[0],
            attempts: [
              { id: 'attempt-1', userAnswer: '5', recallGrade: 'MISSED' },
            ],
          },
          { ...unfinished.items[1], status: 'SKIPPED' },
          {
            ...mockSession.items[0],
            id: 'retry-1',
            status: 'PENDING',
            isRetry: true,
            attempts: [],
          },
        ],
      };
      setupMocksWithStartSession();
      mockActiveSession(withRetry);
      startResumes(withRetry);
      const user = userEvent.setup();
      renderStudyPage();
      expect(screen.getByText('1 of 1 answered')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(await screen.findByText('Retry 1 of 1')).toBeInTheDocument();
    });

    it('finishes a resumed session whose every card is answered', async () => {
      const answered = {
        id: 'session-1',
        items: [
          unfinished.items[0],
          {
            ...unfinished.items[1],
            status: 'COMPLETED',
            attempts: [
              { id: 'attempt-2', userAnswer: 'Paris', recallGrade: 'NAILED' },
            ],
          },
        ],
      };
      setupMocksWithStartSession();
      mockActiveSession(answered);
      startResumes(answered);
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(
        await screen.findByRole('heading', { name: /session complete/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/you answered 2 of 2 cards/i),
      ).toBeInTheDocument();
      expect(
        vi.mocked(trpc.study.finishSession.useMutation).mock.results.at(-1)
          ?.value.mutate,
      ).toHaveBeenCalledWith({ id: 'session-1' });
    });

    it('offers no resuming when there is none', () => {
      setupMocksWithStartSession();
      renderStudyPage();

      expect(screen.queryByText('Resume session?')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Abandon session' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('keyboard shortcuts', () => {
    it('starts session on Enter key during idle phase', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();

      // Should be in idle phase with start button
      expect(
        screen.getByRole('button', { name: /test deck/i }),
      ).toBeInTheDocument();

      // Press Enter to start
      await user.keyboard('{Enter}');

      // Should now be in answering phase
      await waitFor(() => {
        expect(screen.getByText('What is 2+2?')).toBeInTheDocument();
      });
      expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    /** startSession's mutate, starting the session at once, or never. */
    function mockStart({ resolves = true } = {}) {
      setupMocksWithStartSession();
      const mutate = vi.fn();
      vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
        ((opts?: { onSuccess?: (data: typeof mockSession) => void }) => ({
          mutate: mutate.mockImplementation(() => {
            if (resolves) opts?.onSuccess?.(mockSession);
          }),
        })) as unknown as typeof trpc.study.startSession.useMutation,
      );
      return mutate;
    }

    it.each([
      ['the Next button', { name: 'Next' }],
      ['the title card', { name: /test deck/i }],
    ])('starts one session on Enter with %s focused', async (_, button) => {
      // Still starting when a second start would come, as over the network
      const start = mockStart({ resolves: false });
      const user = userEvent.setup();
      renderStudyPage();
      screen.getByRole('button', button).focus();

      await user.keyboard('{Enter}');

      expect(start).toHaveBeenCalledTimes(1);
    });

    it('moves on one card on Enter with the Next button focused', async () => {
      setupMocksWithStartSession();
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      async function answerAndPressEnterOnNext(answer: string) {
        await user.type(await screen.findByRole('textbox'), `${answer}{Enter}`);
        await findResult();
        screen.getByRole('button', { name: 'Next' }).focus();
        await user.keyboard('{Enter}');
      }

      await answerAndPressEnterOnNext('4');
      expect(await screen.findByText('Card 2 of 2')).toBeInTheDocument();
      // On the last card, moving on twice would finish the session twice
      await answerAndPressEnterOnNext('Paris');

      expect(
        await screen.findByRole('heading', { name: /session complete/i }),
      ).toBeInTheDocument();
      expect(
        vi.mocked(trpc.study.finishSession.useMutation).mock.results.at(-1)
          ?.value.mutateAsync,
      ).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/failed/i)).not.toBeInTheDocument();
    });

    it('accepts the answer on Enter with "My answer was correct" focused, without moving on', async () => {
      setupMocksWithStartSession('incorrect');
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      await user.type(screen.getByRole('textbox'), 'four{Enter}');
      await findResult();
      screen.getByRole('button', { name: 'My answer was correct' }).focus();

      await user.keyboard('{Enter}');

      await waitFor(() => {
        expect(screen.getByTestId('result')).toHaveTextContent('Nailed it');
      });
      expect(screen.queryByText('Card 2 of 2')).not.toBeInTheDocument();
    });
  });
});

describe('a reversible deck (#82)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const reversibleDeck = {
    ...mockDeck,
    reversible: true,
    forwardLabel: 'Answers from questions',
    reverseLabel: 'Questions from answers',
  };

  /** The deck made reversible, starting sessions in the direction asked. */
  function setupReversible() {
    setupMocksWithStartSession();
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: reversibleDeck,
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof trpc.deck.getById.useQuery>);
    const start = vi.fn();
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
      onSuccess?: (data: unknown) => void;
    }) => ({
      mutate: start.mockImplementation((input: { direction: string }) =>
        opts?.onSuccess?.(sessionIn(input.direction)),
      ),
    })) as unknown as typeof trpc.study.startSession.useMutation);
    return start;
  }

  const directions = () =>
    within(screen.getByRole('group', { name: 'Direction' }));

  it('says below the toggle what the direction chosen asks for', async () => {
    setupReversible();
    const user = userEvent.setup();
    renderStudyPage();
    expect(
      screen.getByText('Each card shows its front; type the answer'),
    ).toBeInTheDocument();

    await user.click(
      directions().getByRole('button', { name: /questions from answers/i }),
    );

    expect(
      screen.getByText('Each card shows its answer; type the front'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'About Direction' }),
    ).not.toBeInTheDocument();
  });

  it('offers the direction beside length and mode, by its Direction Labels, Forward to start', () => {
    setupReversible();
    renderStudyPage();

    const forward = directions().getByRole('button', {
      name: /answers from questions/i,
    });
    expect(forward).toHaveAttribute('aria-pressed', 'true');
    expect(
      directions().getByRole('button', { name: /questions from answers/i }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
      {
        deckId: 'deck-1',
        sessionType: 'STANDARD',
        studyMode: 'STUDY',
        direction: 'FORWARD',
      },
      expect.anything(),
    );
  });

  it("doesn't offer a direction on a deck studied one way", () => {
    setupMocksWithStartSession();
    renderStudyPage();

    expect(screen.queryByRole('group', { name: 'Direction' })).toBeNull();
  });

  it('previews and starts the direction chosen, remembered for the deck', async () => {
    const start = setupReversible();
    const user = userEvent.setup();
    const { unmount } = renderStudyPage();

    await user.click(
      directions().getByRole('button', { name: /questions from answers/i }),
    );
    expect(trpc.study.queuePreview.useQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ direction: 'REVERSE' }),
      expect.anything(),
    );
    unmount();
    renderStudyPage();
    expect(
      directions().getByRole('button', { name: /questions from answers/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /test deck/i }));

    expect(start).toHaveBeenCalledWith({
      deckId: 'deck-1',
      sessionType: 'STANDARD',
      studyMode: 'STUDY',
      direction: 'REVERSE',
    });
  });

  it('asks for the front in Reverse, showing the primary answer', async () => {
    setupReversible();
    localStorage.setItem('study-hall:direction:deck-1', 'REVERSE');
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    expect(await screen.findByText('4')).toBeInTheDocument();
    expect(screen.queryByText('What is 2+2?')).toBeNull();
    await user.type(screen.getByRole('textbox'), 'What is 2+2?{Enter}');

    expect(await screen.findByTestId('correct-answer')).toHaveTextContent(
      /What is 2\+2\?/,
    );
    expect(trpc.card.history.useQuery).toHaveBeenLastCalledWith(
      { cardId: 'card-1', direction: 'REVERSE' },
      expect.anything(),
    );
  });

  it('marks the card known in the direction being studied', async () => {
    setupReversible();
    localStorage.setItem('study-hall:direction:deck-1', 'REVERSE');
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(await screen.findByRole('textbox'), 'four{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Mark known' }));

    expect(mockMarkKnown).toHaveBeenCalledWith({
      cardIds: ['card-1'],
      directions: ['REVERSE'],
    });
  });

  describe('cards that share an answer (#96)', () => {
    /** Answers in Reverse resolve or reject as given, one per answer. */
    function answersInReverse(...replies: (object | Error)[]) {
      setupReversible();
      localStorage.setItem('study-hall:direction:deck-1', 'REVERSE');
      const submit = vi.fn();
      for (const reply of replies) {
        submit.mockImplementationOnce((args: { userAnswer: string }) =>
          reply instanceof Error
            ? Promise.reject(reply)
            : Promise.resolve({
                id: 'attempt-1',
                userAnswer: args.userAnswer,
                ...reply,
              }),
        );
      }
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutateAsync: submit,
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
    }

    const alreadyGuessed = apiError(
      'PRECONDITION_FAILED',
      'Aruba already correctly guessed. Give a different answer.',
    );

    it('says a front was already correctly guessed and takes another answer', async () => {
      answersInReverse(alreadyGuessed, {
        recallGrade: 'NAILED',
        otherFront: null,
      });
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      await user.type(await screen.findByRole('textbox'), 'Aruba{Enter}');

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Aruba already correctly guessed. Give a different answer.',
      );
      expect(screen.getByRole('textbox')).toHaveValue('');
      expect(screen.queryByText(/failed to submit/i)).toBeNull();
      expect(screen.queryByTestId('correct-answer')).toBeNull();

      await user.type(screen.getByRole('textbox'), 'What is 2+2?{Enter}');

      expect(await screen.findByTestId('correct-answer')).toBeInTheDocument();
      expect(screen.queryByText(/already correctly guessed/)).toBeNull();
    });

    it('says another refusal failed, as any failed answer', async () => {
      answersInReverse(apiError('CONFLICT', 'This deck is archived.'));
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      await user.type(await screen.findByRole('textbox'), 'Aruba{Enter}');

      expect(
        await screen.findByText('Failed to submit answer. Please try again.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('status')).toBeNull();
    });

    it("shows an answer accepted as another card's front as any accepted answer", async () => {
      answersInReverse({
        recallGrade: 'NAILED',
        matchedAnswer: 'Four, spelled out',
        otherFront: 'Four, spelled out',
      });
      const user = userEvent.setup();
      renderStudyPage();
      await user.click(screen.getByRole('button', { name: /test deck/i }));

      await user.type(
        await screen.findByRole('textbox'),
        'Four, spelled out{Enter}',
      );

      // This card's front, not the other's, and nothing said of it
      const back = await screen.findByTestId('correct-answer');
      expect(back.querySelector('[data-card-part="text"]')).toHaveTextContent(
        /^What is 2\+2\?$/,
      );
      expect(screen.queryByText(/matched/i)).toBeNull();
    });
  });

  it('says which direction an unfinished session is in', () => {
    setupReversible();
    mockActiveSession(sessionIn('REVERSE'));
    renderStudyPage();

    expect(screen.getByText('Resume session?')).toBeInTheDocument();
    expect(screen.getByText(/Questions from answers/)).toBeInTheDocument();
  });
});

describe("the card's main text held in place (#123)", () => {
  /** Answers card-1 ("What is 2+2?") with the grade given. */
  async function answerGraded(grade: Record<string, unknown>) {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
      mutateAsync: vi.fn((args) =>
        Promise.resolve({
          id: 'attempt-1',
          userAnswer: args.userAnswer,
          ...grade,
        }),
      ),
    } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), 'four{Enter}');
    await findResult();
    return user;
  }

  /**
   * The text of each of the back's parts, in the order shown, a part of
   * several things (the action row) giving each, side by side.
   */
  function backParts() {
    const back = screen.getByTestId('correct-answer');
    return [...back.querySelectorAll('[data-card-part]')].map((part) => {
      const texts =
        part.children.length > 1
          ? [...part.children].map((child) => child.textContent)
          : [part.textContent];
      return `${part.getAttribute('data-card-part')}: ${texts.join(' | ')}`;
    });
  }

  it("shows the back's parts in order, its actions on one row", async () => {
    await answerGraded({ recallGrade: 'MISSED' });

    expect(backParts()).toEqual([
      'asked: What is 2+2?',
      'text: 4',
      'grade: Needs review',
      'actions: My answer was correct | Mark known',
    ]);
  });

  it('puts the notes after the actions', async () => {
    await answerGraded({ recallGrade: 'GOOD', accentMismatch: true });

    expect(backParts()).toEqual([
      'asked: What is 2+2?',
      'text: 4',
      'grade: Good',
      'actions: Mark known',
      'notes: Check the accents in the answer above.',
    ]);
  });

  it('shows what Mark known did in the action row', async () => {
    const user = await answerGraded({ recallGrade: 'NAILED' });

    await user.click(screen.getByRole('button', { name: 'Mark known' }));

    expect(backParts()).toContain('actions: Marked known');
  });

  it('hangs what was asked from the answer, so it never pushes it down', async () => {
    await answerGraded({ recallGrade: 'NAILED' });

    const back = screen.getByTestId('correct-answer');
    const asked = back.querySelector('[data-card-part="asked"]');
    const text = back.querySelector('[data-card-part="text"]');
    expect(asked?.parentElement).toHaveAttribute('data-card-anchor');
    expect(text?.parentElement).toBe(asked?.parentElement);
  });

  it("anchors the front's text as the back's answer is", async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));

    // Once the title card has slid away
    await waitFor(() =>
      expect(document.querySelectorAll('[data-card-part="text"]')).toHaveLength(
        1,
      ),
    );
    const text = document.querySelector('[data-card-part="text"]');
    expect(text).toHaveTextContent('What is 2+2?');
    expect(text?.parentElement).toHaveAttribute('data-card-anchor');
  });
});

describe('retiring a card from the study screen (#86)', () => {
  const mockRetire = vi.fn();

  beforeEach(() => {
    vi.mocked(trpc.card.retire.useMutation).mockReturnValue({
      mutateAsync: mockRetire.mockResolvedValue({ retiredCount: 1 }),
      isPending: false,
    } as unknown as ReturnType<typeof trpc.card.retire.useMutation>);
  });

  /** Answers card-1, which the app suggests retiring when `canRetire`. */
  async function answerCardOne(canRetire: boolean) {
    setupMocksWithStartSession();
    mockCardHistory((cardId) => ({
      ...historyOfCardOne(),
      progress: {
        lifecycleState: 'REINFORCING',
        isKnown: true,
        dueAt: null,
        canRetire: cardId === 'card-1' && canRetire,
      },
    }));
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(screen.getByRole('textbox'), '4{Enter}');
    await findResult();
    return user;
  }

  it('asks in place before retiring a card the app suggests retiring', async () => {
    const user = await answerCardOne(true);

    await user.click(screen.getByRole('button', { name: 'Retire this card?' }));
    expect(
      screen.getByText("It won't come up again until you unretire it."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mockRetire).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retire' }));

    expect(mockRetire).toHaveBeenCalledWith({ cardIds: ['card-1'] });
    expect(await screen.findByText('Retired')).toBeInTheDocument();
  });

  it('keeps the card, asking nothing more, on Keep', async () => {
    const user = await answerCardOne(true);

    await user.click(screen.getByRole('button', { name: 'Retire this card?' }));
    await user.click(screen.getByRole('button', { name: 'Keep' }));

    expect(mockRetire).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Retire this card?' }),
    ).toBeInTheDocument();
  });

  it('undoes retiring, offering it again', async () => {
    const undoRetire = vi.fn().mockResolvedValue({ undoneCount: 1 });
    vi.mocked(trpc.card.undoRetire.useMutation).mockReturnValue({
      mutateAsync: undoRetire,
      isPending: false,
    } as unknown as ReturnType<typeof trpc.card.undoRetire.useMutation>);
    const user = await answerCardOne(true);
    await user.click(screen.getByRole('button', { name: 'Retire this card?' }));
    await user.click(screen.getByRole('button', { name: 'Retire' }));
    await screen.findByText('Retired');

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(undoRetire).toHaveBeenCalledWith({ cardIds: ['card-1'] });
    await waitFor(() =>
      expect(screen.queryByText('Retired')).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole('button', { name: 'Retire this card?' }),
    ).toBeInTheDocument();
  });

  it("doesn't offer it on a card that can't retire", async () => {
    await answerCardOne(false);

    expect(
      screen.queryByRole('button', { name: 'Retire this card?' }),
    ).not.toBeInTheDocument();
  });
});

describe('reviewing retired cards (#86)', () => {
  const modeRow = () =>
    within(screen.getByRole('group', { name: 'Study mode' }));
  const withRetired = (retiredCount: number) =>
    vi.mocked(trpc.deck.getById.useQuery).mockReturnValue({
      data: { ...mockDeck, retiredCount },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof trpc.deck.getById.useQuery>);

  it('offers Review retired only on a deck with retired cards', () => {
    setupMocksWithStartSession();
    const { unmount } = renderStudyPage();
    expect(
      modeRow().queryByRole('button', { name: /review retired/i }),
    ).not.toBeInTheDocument();
    unmount();

    withRetired(2);
    renderStudyPage();
    expect(
      modeRow().getByRole('button', { name: /review retired/i }),
    ).toBeInTheDocument();
  });

  it('counts the retired cards on the title card, not those due', async () => {
    setupMocksWithStartSession();
    withRetired(2);
    const user = userEvent.setup();
    const { unmount } = renderStudyPage();

    await user.click(
      modeRow().getByRole('button', { name: /review retired/i }),
    );

    expect(screen.getByText('2 retired cards')).toBeInTheDocument();
    expect(screen.queryByText(/in deck/)).not.toBeInTheDocument();
    unmount();

    // A sample of them, when there are more than a session holds
    withRetired(30);
    mockQueuePreview({
      sessionSize: 12,
      dueCount: 0,
      newCount: 0,
      nextDueAt: null,
    });
    renderStudyPage();
    expect(screen.getByText('12 of 30 retired cards')).toBeInTheDocument();
  });

  it('starts a session reviewing the retired cards when chosen', async () => {
    const start = vi.fn();
    setupMocksWithStartSession();
    withRetired(2);
    vi.mocked(trpc.study.startSession.useMutation).mockReturnValue({
      mutate: start,
    } as unknown as ReturnType<typeof trpc.study.startSession.useMutation>);
    const user = userEvent.setup();
    renderStudyPage();

    await user.click(
      modeRow().getByRole('button', { name: /review retired/i }),
    );
    await user.click(screen.getByRole('button', { name: /test deck/i }));

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ studyMode: 'REVIEW_RETIRED' }),
    );
  });

  it('offers to unretire the cards missed, ticked to start', async () => {
    const unretire = vi.fn().mockResolvedValue({ unretiredCount: 1 });
    setupMocksWithStartSession();
    withRetired(2);
    vi.mocked(trpc.card.unretire.useMutation).mockReturnValue({
      mutateAsync: unretire,
      isPending: false,
    } as unknown as ReturnType<typeof trpc.card.unretire.useMutation>);
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
      onSuccess?: (data: typeof mockSession) => void;
    }) => ({
      mutate: vi.fn(() =>
        opts?.onSuccess?.({ ...mockSession, studyMode: 'REVIEW_RETIRED' }),
      ),
    })) as unknown as typeof trpc.study.startSession.useMutation);
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));

    // card-1 missed, card-2 answered right
    await user.click(screen.getByRole('button', { name: /i don't know/i }));
    await findResult();
    await user.click(screen.getByRole('button', { name: /finish session/i }));
    await screen.findByRole('heading', { name: /session complete/i });

    const missed = screen.getByRole('group', {
      name: 'Unretire missed cards?',
    });
    expect(
      within(missed).getByRole('checkbox', { name: 'What is 2+2?' }),
    ).toBeChecked();
    await user.click(
      within(missed).getByRole('button', { name: 'Unretire 1 card' }),
    );

    expect(unretire).toHaveBeenCalledWith({ cardIds: ['card-1'] });
    expect(await screen.findByText('Unretired 1 card')).toBeInTheDocument();
  });
});

describe('holding the card in one place (#122)', () => {
  /**
   * The study screen's card is drawn first in its stage, which every screen
   * shares, so nothing shown with it sits above it and moves it.
   */
  function expectCardFirst(text: string | RegExp) {
    const stages = document.querySelectorAll('[data-study-stage]');
    expect(stages).toHaveLength(1);
    expect(stages[0].firstElementChild).toHaveTextContent(text);
    // Centred, what's below the card would move it up and down
    expect(stages[0]).not.toHaveClass('justify-center');
  }

  async function start() {
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    return user;
  }

  it('draws the title card first, the options after it', () => {
    setupMocksWithStartSession();
    renderStudyPage();

    expectCardFirst('Test Deck');
  });

  it('draws the title card first, Resume and Abandon after it', () => {
    setupMocksWithStartSession();
    mockActiveSession({ ...mockSession, items: mockSession.items });
    renderStudyPage();

    expect(screen.getByText('Resume session?')).toBeInTheDocument();
    expectCardFirst('Test Deck');
  });

  it('draws the card in play first, and an error after it', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.dontKnow.useMutation).mockReturnValue({
      mutateAsync: vi.fn(() => Promise.reject(new Error('network'))),
    } as unknown as ReturnType<typeof trpc.study.dontKnow.useMutation>);
    const user = await start();

    await user.click(screen.getByRole('button', { name: /i don't know/i }));

    const error = await screen.findByText(/failed to submit answer/i);
    expectCardFirst('What is 2+2?');
    const card =
      document.querySelector('[data-study-stage]')?.firstElementChild;
    expect(
      card &&
        card.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('draws a graded card first, its answer and history after it', async () => {
    setupMocksWithStartSession();
    mockCardHistory();
    const user = await start();

    await user.type(screen.getByRole('textbox'), '4{Enter}');
    await findResult();

    expectCardFirst('What is 2+2?');
  });

  it('draws the summary first', async () => {
    setupMocksWithStartSession();
    const user = await start();

    await user.click(screen.getByRole('button', { name: /finish session/i }));

    await screen.findByRole('heading', { name: /session complete/i });
    expectCardFirst(/session complete/i);
  });

  it('draws the card saying nothing is due first', async () => {
    setupMocksWithStartSession();
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
      ((opts?: { onSuccess?: (data: null) => void }) =>
        ({
          mutate: vi.fn(() => opts?.onSuccess?.(null)),
        }) as unknown as ReturnType<
          typeof trpc.study.startSession.useMutation
        >) as unknown as typeof trpc.study.startSession.useMutation,
    );
    await start();

    expectCardFirst(/nothing is due right now/i);
  });
});

describe('starting another session (#93)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  /** Starts sessions as the API would, counting the starts. */
  function setupStarts() {
    setupMocksWithStartSession();
    const start = vi.fn();
    vi.mocked(trpc.study.startSession.useMutation).mockImplementation(((opts?: {
      onSuccess?: (data: unknown) => void;
    }) => ({
      mutate: start.mockImplementation(() => opts?.onSuccess?.(mockSession)),
    })) as unknown as typeof trpc.study.startSession.useMutation);
    return start;
  }

  /** Answers both cards of a session and moves on to its end. */
  async function studyToTheEnd(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    for (const answer of ['4', 'Paris']) {
      await user.type(await screen.findByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      await user.click(await screen.findByRole('button', { name: /next/i }));
    }
    await screen.findByRole('heading', { name: /session complete/i });
  }

  const choice = (group: string, name: RegExp) =>
    within(screen.getByRole('group', { name: group })).getByRole('button', {
      name,
    });

  it('goes back to the title card and its options, starting nothing', async () => {
    const start = setupStarts();
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);

    await user.click(
      screen.getByRole('button', { name: 'Start another session' }),
    );

    expect(
      await screen.findByRole('button', { name: /test deck/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /session complete/i }),
    ).toBeNull();
    expect(
      screen.getByRole('group', { name: 'Session length' }),
    ).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('looks again at what a session would hold, the one finished not offered to resume', async () => {
    setupStarts();
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);
    vi.mocked(mockInvalidateQueuePreview).mockClear();

    await user.click(
      screen.getByRole('button', { name: 'Start another session' }),
    );

    expect(mockInvalidateQueuePreview).toHaveBeenCalledWith({
      deckId: 'deck-1',
    });
    expect(mockSetActiveSession).toHaveBeenCalledWith(
      { deckId: 'deck-1' },
      null,
    );
    expect(screen.queryByText('Resume session?')).toBeNull();
  });

  it('starts the next session with Enter from the title card', async () => {
    const start = setupStarts();
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);
    await user.click(
      screen.getByRole('button', { name: 'Start another session' }),
    );
    await screen.findByRole('button', { name: /test deck/i });

    await user.keyboard('{Enter}');

    expect(await screen.findByText('Card 1 of 2')).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('keeps the options chosen, and starts with any changed', async () => {
    const start = setupStarts();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(choice('Session length', /quick/i));
    await user.click(choice('Study mode', /cram/i));
    await studyToTheEnd(user);

    await user.click(
      screen.getByRole('button', { name: 'Start another session' }),
    );
    expect(choice('Session length', /quick/i)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(choice('Study mode', /cram/i)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(choice('Session length', /deep/i));
    await user.click(await screen.findByRole('button', { name: /test deck/i }));

    expect(start).toHaveBeenLastCalledWith({
      deckId: 'deck-1',
      sessionType: 'DEEP',
      studyMode: 'CRAM',
      direction: 'FORWARD',
    });
    expect(await screen.findByText('Card 1 of 2')).toBeInTheDocument();
  });
});

describe("Today's next steps at the end of a deck's session (#118)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    vi.mocked(trpc.today.get.useQuery).mockReturnValue({
      data: undefined,
    } as ReturnType<typeof trpc.today.get.useQuery>);
  });

  type Today = inferRouterOutputs<AppRouter>['today']['get'];
  type ReviewDeck = Today['review']['decks'][number];

  const reviewDeck = (
    id: string,
    name: string,
    overrides: Partial<ReviewDeck> = {},
  ): ReviewDeck => ({
    id,
    name,
    course: null,
    cardCount: 10,
    dueCount: 4,
    newCount: 0,
    cramUntil: null,
    ticked: true,
    ...overrides,
  });

  function mockToday({
    decks = [] as ReviewDeck[],
    continueLearning = [] as Today['continueLearning'],
  } = {}) {
    vi.mocked(trpc.today.get.useQuery).mockReturnValue({
      data: {
        review: { decks, nextDueAt: null },
        continueLearning,
        previews: { decks: [], courses: [] },
        aiPaused: false,
      },
    } as unknown as ReturnType<typeof trpc.today.get.useQuery>);
  }

  /** Answers both cards of a session and moves on to its end. */
  async function studyToTheEnd(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    for (const answer of ['4', 'Paris']) {
      await user.type(await screen.findByRole('textbox'), `${answer}{Enter}`);
      await findResult();
      await user.click(await screen.findByRole('button', { name: /next/i }));
    }
    await screen.findByRole('heading', { name: /session complete/i });
  }

  const offers = () =>
    within(screen.getByRole('list', { name: 'Next steps' }))
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]);

  it("offers the next ticked deck in Today's order and the first course's next step, after Start another session", async () => {
    setupMocksWithStartSession();
    mockToday({
      decks: [
        reviewDeck('deck-1', 'Test Deck', { dueCount: 9 }),
        reviewDeck('deck-9', 'Unticked', { dueCount: 8, ticked: false }),
        reviewDeck('deck-2', 'Capitals'),
        reviewDeck('deck-3', 'Italian', { dueCount: 0, newCount: 5 }),
      ],
      continueLearning: [
        {
          id: 'course-1',
          title: 'Italian for travel',
          goal: 'Order dinner',
          deadline: null,
          next: {
            kind: 'LESSON',
            lesson: { id: 'lesson-3', title: 'Greetings', written: true },
          },
        },
      ],
    });
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);

    expect(offers()).toEqual([
      ['Next deck: Capitals (4 due)', '/decks/deck-2'],
      ['Continue: Greetings', '/lessons/lesson-3'],
    ]);
    // Start another session first, keeping focus and Enter (#93, #94)
    expect(
      screen.getByRole('button', { name: 'Start another session' }),
    ).toHaveFocus();
  });

  it('leaves out a step there is none for', async () => {
    setupMocksWithStartSession();
    mockToday({ decks: [reviewDeck('deck-1', 'Test Deck')] });
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);

    expect(screen.queryByRole('list', { name: 'Next steps' })).toBeNull();
  });

  it("opens the next deck's own title card", async () => {
    setupMocksWithStartSession();
    mockToday({
      decks: [
        reviewDeck('deck-1', 'Test Deck'),
        reviewDeck('deck-2', 'Capitals'),
      ],
    });
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);

    await user.click(
      screen.getByRole('link', { name: 'Next deck: Capitals (4 due)' }),
    );

    expect(
      await screen.findByRole('button', { name: /test deck/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /session complete/i }),
    ).toBeNull();
    expect(trpc.deck.getById.useQuery).toHaveBeenLastCalledWith(
      { id: 'deck-2' },
      expect.anything(),
    );
  });

  it('glows on a step with focus, as Enter would open it (#94)', async () => {
    setupMocksWithStartSession();
    mockToday({
      decks: [
        reviewDeck('deck-1', 'Test Deck'),
        reviewDeck('deck-2', 'Capitals'),
      ],
    });
    const user = userEvent.setup();
    renderStudyPage();
    await studyToTheEnd(user);
    const nextDeck = screen.getByRole('link', {
      name: 'Next deck: Capitals (4 due)',
    });
    expect(nextDeck).not.toHaveClass('animate-pulse-halo');

    act(() => nextDeck.focus());

    expect(nextDeck).toHaveClass('animate-pulse-halo');
  });

  it("refreshes Today, as the deck's counts have changed", async () => {
    setupMocksWithStartSession();
    mockToday();
    const user = userEvent.setup();
    renderStudyPage();
    mockInvalidateToday.mockClear();
    await studyToTheEnd(user);

    expect(mockInvalidateToday).toHaveBeenCalled();
  });
});

describe('the glow on what Enter will press (#94)', () => {
  /** Whether a control shows the glow that says Enter will press it. */
  const isGlowing = (element: HTMLElement) =>
    element.classList.contains('animate-pulse-halo');

  const nextButton = () => screen.getByRole('button', { name: /^next$/i });

  /** Whether the title card's border shows the glow. */
  const titleCardGlows = (titleCard: HTMLElement) =>
    titleCard.querySelector('.animate-pulse-halo-border') !== null;

  /** Starts a session and answers its first card, which then shows graded. */
  async function gradeFirstCard() {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(await screen.findByRole('textbox'), '4{Enter}');
    await findResult();
    return user;
  }

  it('glows Next or the title card, whichever has focus, as Enter presses it', async () => {
    setupMocksWithStartSession();
    renderStudyPage();

    await waitFor(() => expect(nextButton()).toHaveFocus());
    expect(isGlowing(nextButton())).toBe(true);
    const titleCard = screen.getByRole('button', { name: /test deck/i });
    expect(titleCardGlows(titleCard)).toBe(false);

    // Enter on the title card, once it has focus, starts it instead
    act(() => titleCard.focus());
    expect(titleCardGlows(titleCard)).toBe(true);
    expect(isGlowing(nextButton())).toBe(false);
  });

  it('moves focus to Next on a graded card, glowing it', async () => {
    await gradeFirstCard();

    await waitFor(() => expect(nextButton()).toHaveFocus());
    expect(isGlowing(nextButton())).toBe(true);
  });

  it('moves the glow off Next when focus moves to another button, which Enter then presses', async () => {
    const user = await gradeFirstCard();
    // Once focus has moved to Next, so it can't land there after
    await waitFor(() => expect(nextButton()).toHaveFocus());
    const markKnown = screen.getByRole('button', { name: 'Mark known' });

    act(() => markKnown.focus());
    expect(isGlowing(nextButton())).toBe(false);
    await user.keyboard('{Enter}');

    expect(mockMarkKnown).toHaveBeenCalled();
    expect(screen.getByTestId('result')).toBeInTheDocument();
  });

  it('glows Next when nothing has focus, as Enter then moves on', async () => {
    const user = await gradeFirstCard();
    await waitFor(() => expect(nextButton()).toHaveFocus());

    act(() => nextButton().blur());
    expect(isGlowing(nextButton())).toBe(true);
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
  });

  it('puts focus back on Next once Mark known is pressed', async () => {
    const user = await gradeFirstCard();

    await user.click(screen.getByRole('button', { name: 'Mark known' }));

    expect(nextButton()).toHaveFocus();
    expect(isGlowing(nextButton())).toBe(true);
  });

  it('puts focus on Next once "My answer was correct" is pressed', async () => {
    setupMocksWithStartSession('incorrect');
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(await screen.findByRole('textbox'), 'four{Enter}');

    await user.click(
      await screen.findByRole('button', { name: 'My answer was correct' }),
    );

    expect(nextButton()).toHaveFocus();
  });

  it('puts focus on Next when edit mode ends on a graded card', async () => {
    const user = await gradeFirstCard();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
    );
    await user.click(screen.getByRole('button', { name: 'Edit card' }));

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(nextButton()).toHaveFocus());
    expect(isGlowing(nextButton())).toBe(true);
  });

  it("puts focus on the first answer when edit mode opens on a graded card's answers", async () => {
    const user = await gradeFirstCard();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Edit card' })).toBeEnabled(),
    );

    await user.click(screen.getByRole('button', { name: 'Edit card' }));

    expect(screen.getByRole('textbox', { name: 'Answer 1' })).toHaveFocus();
    expect(isGlowing(nextButton())).toBe(false);
  });

  it('keeps Next glowing once the card is flipped, its flip button gone', async () => {
    const user = await gradeFirstCard();
    await user.click(screen.getByRole('button', { name: 'Flip to front' }));
    const flip = screen.getByRole('button', { name: 'Flip to back' });
    act(() => flip.focus());
    expect(isGlowing(nextButton())).toBe(false);

    await user.click(flip);

    expect(nextButton()).toHaveFocus();
    expect(isGlowing(nextButton())).toBe(true);
  });

  it("glows the answer's submit arrow only while the answer has focus", async () => {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    const answer = await screen.findByRole('textbox');
    await user.type(answer, '4');
    const submit = screen.getByRole('button', { name: /submit/i });
    expect(isGlowing(submit)).toBe(true);

    act(() => answer.blur());

    expect(isGlowing(submit)).toBe(false);
    expect(isGlowing(nextButton())).toBe(false);
  });

  it('glows Previous while it has focus after going back, and nothing once it loses it', async () => {
    const user = await gradeFirstCard();
    await user.click(nextButton());
    await screen.findByText('Capital of France?');

    await user.click(screen.getByRole('button', { name: /previous/i }));
    const previous = await screen.findByRole('button', { name: /previous/i });
    await waitFor(() => expect(previous).toHaveFocus());
    expect(isGlowing(previous)).toBe(true);
    expect(isGlowing(nextButton())).toBe(false);

    // Reviewing an answer, Enter with nothing focused does nothing
    act(() => previous.blur());
    expect(isGlowing(previous)).toBe(false);
    expect(isGlowing(nextButton())).toBe(false);
  });
});

describe("the card kept in view above a phone's keyboard (#140)", () => {
  /**
   * A phone's visual viewport, as Safari gives one: `height` visible of
   * the layout viewport's 768 (jsdom's window), `offsetTop` scrolled down
   * within it, `pageTop` down the page. iOS 26's Safari (`ios26`) shrinks
   * the window (`innerHeight`) with the visual viewport, firing no resize
   * of its own, and shows the field by scrolling the page itself, so
   * `scrollY`, `offsetTop` and `pageTop` are all the same, as read in Web
   * Inspector on an iPhone.
   */
  function phoneViewport({ ios26 = false } = {}) {
    const viewport = Object.assign(new EventTarget(), {
      height: 768,
      offsetTop: 0,
      pageTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      value: 768,
    });
    const resize = (height: number, offsetTop: number) =>
      act(() => {
        if (ios26) {
          vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height);
          vi.spyOn(window, 'scrollY', 'get').mockReturnValue(offsetTop);
          Object.assign(viewport, { height, offsetTop, pageTop: offsetTop });
        } else {
          const pageTop = window.scrollY + offsetTop;
          Object.assign(viewport, { height, offsetTop, pageTop });
        }
        viewport.dispatchEvent(new Event('resize'));
      });
    return {
      openKeyboard(height: number, offsetTop = 0) {
        resize(height, offsetTop);
      },
      closeKeyboard() {
        resize(768, 0);
      },
      /**
       * Safari scrolling the page on, as it does while its keyboard moves,
       * leaving the visual viewport and the page's scroll where given
       */
      scroll({
        offsetTop,
        pageTop,
        scrollY,
      }: { offsetTop?: number; pageTop?: number; scrollY?: number } = {}) {
        act(() => {
          if (offsetTop !== undefined) viewport.offsetTop = offsetTop;
          if (pageTop !== undefined) viewport.pageTop = pageTop;
          if (scrollY !== undefined) {
            vi.spyOn(window, 'scrollY', 'get').mockReturnValue(scrollY);
          }
          viewport.dispatchEvent(new Event('scroll'));
        });
      },
    };
  }

  const cardFace = () =>
    screen.getAllByText('What is 2+2?')[0].closest('[data-card-face]')!;

  afterEach(() => {
    Reflect.deleteProperty(window, 'visualViewport');
    Reflect.deleteProperty(document.documentElement, 'clientHeight');
    vi.restoreAllMocks();
  });

  async function start({ strict = false } = {}) {
    const user = userEvent.setup();
    renderStudyPage('deck-1', { strict });
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await screen.findByRole('textbox');
    return user;
  }

  it('hides Previous and Next while the card waits for its answer, and fits the card in the room above the keyboard', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    await start();

    phone.openKeyboard(340);

    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    // What's visible, less the answer field below the card and a margin
    expect(cardFace()).toHaveStyle({ maxHeight: '228px' });
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it("leaves nothing of a graded card capped at the room it was fitted to, so a back taller than that pushes what's below down (#148)", async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    const user = await start();
    phone.openKeyboard(340);
    const fitted = cardFace();
    expect(fitted).toHaveStyle({ maxHeight: '228px' });

    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await screen.findByTestId('result');
    // Reused as the grid holding both faces
    expect(fitted.querySelectorAll('[data-card-face]')).toHaveLength(2);

    // The card waiting for its answer is one face; graded, React reuses
    // that element for the grid holding both faces. On an iPhone it kept
    // the cap, so a taller back grew over Previous, Next and "Your answer"
    // (measured: the grid's max-height 299px, its faces 361px)
    expect(fitted.getAttribute('style') ?? '').not.toContain('max-height');
  });

  it('fits the card the same in a Safari that shrinks the window with the keyboard, as iOS 26 does', async () => {
    setupMocksWithStartSession();
    // An iPhone's numbers from Safari's Web Inspector: 714 tall, 384 with
    // the keyboard open, the page scrolled 330 down to show the field
    const phone = phoneViewport({ ios26: true });
    await start();

    phone.openKeyboard(384, 330);

    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(cardFace()).toHaveStyle({ maxHeight: '272px' });
    // Room below the page as tall as the keyboard, measured from the layout
    // viewport, which keeps its height
    expect(document.querySelector('[data-keyboard-room]')).toHaveStyle({
      height: '384px',
    });
  });

  /**
   * The card's area lined up by the browser, which alone knows where what's
   * visible starts while Safari's keyboard moves: each call's element.
   */
  function cardLineUps() {
    const scrollIntoView = vi
      .spyOn(Element.prototype, 'scrollIntoView')
      .mockImplementation(() => {});
    return {
      count: () =>
        scrollIntoView.mock.contexts.filter(
          (element) =>
            element instanceof Element &&
            element.hasAttribute('data-card-area'),
        ).length,
      lastOptions: () => scrollIntoView.mock.lastCall?.[0],
    };
  }

  it("has the browser scroll the card's top to the top of what's visible as the keyboard opens", async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    await start();
    const lineUps = cardLineUps();

    phone.openKeyboard(340, 50);

    expect(lineUps.count()).toBe(1);
    expect(lineUps.lastOptions()).toEqual({ block: 'start' });
  });

  it('lines the card up again once Safari has stopped scrolling the page as its keyboard opens', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    await start();
    const lineUps = cardLineUps();
    phone.openKeyboard(340, 50);

    // Safari scrolls on after the page's own scroll, as an iPhone showed
    phone.scroll({ offsetTop: 181, pageTop: 399 });

    await waitFor(() => expect(lineUps.count()).toBe(2));
  });

  it('lines the graded card up the same once the keyboard closes, so it stays in place from card to card', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    const user = await start();
    phone.openKeyboard(340);
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await findResult();
    const lineUps = cardLineUps();

    phone.closeKeyboard();

    await waitFor(() => expect(lineUps.count()).toBe(1));
  });

  it('leaves the page alone while the learner drags it, though the toolbar resizes what is visible', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    await start();
    phone.openKeyboard(340);
    const lineUps = cardLineUps();

    act(() => {
      window.dispatchEvent(new Event('touchmove'));
    });
    // Safari's toolbar shrinking as the page is dragged, the keyboard open
    phone.openKeyboard(326);
    phone.scroll();
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(lineUps.count()).toBe(0);
  });

  it("leaves the learner's own scrolling alone once the page has settled", async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    await start();
    phone.openKeyboard(340);
    // The pass that lines the card up once the keyboard has opened
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    const lineUps = cardLineUps();
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 5000);

    phone.scroll();
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(lineUps.count()).toBe(0);
  });

  it('shows the card and its arrows as before once the keyboard closes, and once the card is graded', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    const user = await start();

    phone.openKeyboard(340);
    phone.closeKeyboard();

    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(cardFace().getAttribute('style') ?? '').not.toContain('max-height');
    // The text back at its own size
    expect(
      screen.getAllByText('What is 2+2?')[0].getAttribute('style') ?? '',
    ).not.toContain('font-size');

    phone.openKeyboard(340);
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await findResult();

    // Graded, the card isn't waiting for an answer, keyboard or not
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(cardFace().getAttribute('style') ?? '').not.toContain('max-height');
  });

  it('keeps the room below the page once the keyboard closes, until the session ends, so the page holds its scroll', async () => {
    setupMocksWithStartSession();
    const phone = phoneViewport();
    const user = await start();
    const keyboardRoom = () => document.querySelector('[data-keyboard-room]');

    phone.openKeyboard(340);
    await user.type(screen.getByRole('textbox'), '4');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    phone.closeKeyboard();
    await findResult();

    // Without it the page would be too short to stay scrolled to the card,
    // and drop back to the header as each answer closes the keyboard
    expect(keyboardRoom()).toHaveStyle({ height: '428px' });

    await user.click(screen.getByRole('button', { name: /finish session/i }));
    await screen.findByRole('heading', { name: /session complete/i });
    expect(keyboardRoom()).toBeNull();
  });

  /** A phone's touch screen, below sm. */
  function touchScreen() {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === '(pointer: coarse)',
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
  }

  /** A tablet's touch screen, from sm, and its width matching every other query. */
  function tabletScreen() {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: true,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
  }

  const keyboardHold = () => document.querySelector('[data-keyboard-hold]');

  describe('opening the keyboard as Start is tapped', () => {
    /** A start the server answers only when the test says. */
    function pendingStart() {
      let answer: ((data: typeof mockSession | null) => void) | undefined;
      vi.mocked(trpc.study.startSession.useMutation).mockImplementation(
        ((opts?: { onSuccess?: (data: typeof mockSession | null) => void }) =>
          ({
            mutate: vi.fn(() => {
              answer = opts?.onSuccess;
            }),
            mutateAsync: vi.fn(),
          }) as unknown as ReturnType<
            typeof trpc.study.startSession.useMutation
          >) as unknown as typeof trpc.study.startSession.useMutation,
      );
      return (data: typeof mockSession | null) => act(() => answer?.(data));
    }

    it("holds a keyboard set up as the answer's, neither capitalising nor correcting (#147)", () => {
      setupBasicMocks();
      touchScreen();
      renderStudyPage();

      expect(keyboardHold()).toHaveAttribute('autocapitalize', 'none');
      expect(keyboardHold()).toHaveAttribute('autocorrect', 'off');
      expect(keyboardHold()).toHaveAttribute('spellcheck', 'false');
    });

    it("holds the keyboard open in a stand-in field while the start waits for the server, then hands it to the first card's answer", async () => {
      setupMocksWithStartSession();
      const answerStart = pendingStart();
      touchScreen();
      const user = userEvent.setup();
      renderStudyPage();

      // iOS opens the keyboard only for focus given during a tap
      await user.click(screen.getByRole('button', { name: /test deck/i }));
      expect(document.activeElement).toBe(keyboardHold());

      answerStart(mockSession);
      expect(await screen.findByRole('textbox')).toHaveFocus();
    });

    it('lets the keyboard close when nothing is due', async () => {
      setupMocksWithStartSession();
      const answerStart = pendingStart();
      touchScreen();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));
      answerStart(null);

      expect(document.activeElement).not.toBe(keyboardHold());
    });

    it('leaves focus alone with a mouse', async () => {
      setupMocksWithStartSession();
      pendingStart();
      const user = userEvent.setup();
      renderStudyPage();

      await user.click(screen.getByRole('button', { name: /test deck/i }));

      expect(document.activeElement).not.toBe(keyboardHold());
    });
  });

  describe('keeping the keyboard open from card to card (#143)', () => {
    const nextButton = () => screen.getByRole('button', { name: 'Next' });
    const answerField = () => screen.getByRole('textbox');

    /** A session started on a phone, its first card's answer holding the keyboard. */
    async function startOnPhone({ strict = false } = {}) {
      setupMocksWithStartSession();
      touchScreen();
      const user = await start({ strict });
      await waitFor(() => expect(answerField()).toHaveFocus());
      return user;
    }

    /** Whether `element` has taken focus since this was called. */
    function tookFocus(element: HTMLElement) {
      let took = false;
      element.addEventListener('focus', () => {
        took = true;
      });
      return () => took;
    }

    it('hands the keyboard to the stand-in once an answer submitted by return is graded, not to Next', async () => {
      const user = await startOnPhone();

      await user.type(answerField(), '4{Enter}');
      await findResult();

      expect(document.activeElement).toBe(keyboardHold());
      expect(nextButton()).not.toHaveFocus();
    });

    it("keeps the answer's focus as the submit arrow is tapped, then hands it to the stand-in", async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4');
      const submit = screen.getByRole('button', { name: /submit/i });
      const submitTookFocus = tookFocus(submit);

      await user.click(submit);
      await findResult();

      expect(submitTookFocus()).toBe(false);
      expect(document.activeElement).toBe(keyboardHold());
    });

    it('keeps the answer\'s focus as "I don\'t know" is tapped, then hands it to the stand-in', async () => {
      const user = await startOnPhone();
      const dontKnow = screen.getByRole('button', { name: "I don't know" });
      const dontKnowTookFocus = tookFocus(dontKnow);

      await user.click(dontKnow);
      await findResult();

      expect(dontKnowTookFocus()).toBe(false);
      expect(document.activeElement).toBe(keyboardHold());
    });

    it("focuses the next card's answer without scrolling the page to it (#159)", async () => {
      // Safari scrolled the field into view as it took focus, mid-slide
      // while the outgoing card still sat above it, past where it lands,
      // and the line-up then snapped the card back, as an iPhone's log
      // showed
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');

      await user.keyboard('{Enter}');

      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      await waitFor(() => expect(answerField()).toHaveFocus());
      const answerFocuses = focus.mock.contexts.flatMap((element, i) =>
        element === answerField() ? [focus.mock.calls[i][0]] : [],
      );
      expect(answerFocuses).not.toHaveLength(0);
      for (const options of answerFocuses) {
        expect(options).toEqual({ preventScroll: true });
      }
    });

    it('still lets the answer be scrolled into view as it takes focus with a mouse (#159)', async () => {
      setupMocksWithStartSession();
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');

      await start();
      await waitFor(() => expect(answerField()).toHaveFocus());

      const answerFocuses = focus.mock.contexts.flatMap((element, i) =>
        element === answerField() ? [focus.mock.calls[i][0]] : [],
      );
      expect(answerFocuses).toContainEqual({ preventScroll: false });
      expect(answerFocuses).not.toContainEqual({ preventScroll: true });
    });

    it("hands each card's answer the keyboard in StrictMode, as the dev server renders the page", async () => {
      // Its extra detaching of the new answer's ref once took the keyboard
      // back to the stand-in, as an iPhone's log showed
      const user = await startOnPhone({ strict: true });

      await user.type(answerField(), '4{Enter}');
      await findResult();
      expect(document.activeElement).toBe(keyboardHold());
      await user.keyboard('{Enter}');

      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      await waitFor(() => expect(answerField()).toHaveFocus());
    });

    it('gives the keyboard back to the answer when it is refused', async () => {
      const user = await startOnPhone();
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutateAsync: vi.fn(() =>
          Promise.reject(
            apiError('PRECONDITION_FAILED', 'Already guessed. Try another.'),
          ),
        ),
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);

      await user.type(answerField(), '5{Enter}');

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Already guessed',
      );
      expect(answerField()).toHaveFocus();
    });

    it('gives the keyboard back to the answer when it fails to save', async () => {
      const user = await startOnPhone();
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutateAsync: vi.fn(() => Promise.reject(new Error('offline'))),
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);

      await user.type(answerField(), '4{Enter}');

      await screen.findByText(/failed to submit answer/i);
      expect(answerField()).toHaveFocus();
      expect(answerField()).toHaveValue('4');
    });

    it('lines the card up again once Safari stops scrolling the page as the answer is tapped with the keyboard open', async () => {
      const phone = phoneViewport();
      const user = await startOnPhone();
      phone.openKeyboard(340);
      await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
      const now = performance.now();
      vi.spyOn(performance, 'now').mockReturnValue(now + 5000);
      act(() => (keyboardHold() as HTMLElement).focus());
      const lineUps = cardLineUps();

      await user.click(answerField());
      // Safari scrolling the field into view, as an iPhone showed
      phone.scroll({ offsetTop: 299 });

      await waitFor(() => expect(lineUps.count()).toBeGreaterThan(0));
    });

    it("presses Next on return from the graded card, the next card's answer taking the keyboard", async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();

      await user.keyboard('{Enter}');

      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      await waitFor(() => expect(answerField()).toHaveFocus());
    });

    it("keeps the keyboard as the Next arrow is tapped, the next card's answer taking it", async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();
      const nextTookFocus = tookFocus(nextButton());

      await user.click(nextButton());

      expect(await screen.findByText('Capital of France?')).toBeInTheDocument();
      await waitFor(() => expect(answerField()).toHaveFocus());
      expect(nextTookFocus()).toBe(false);
    });

    it('glows Next on the graded card as what return presses, on a touch screen too', async () => {
      const user = await startOnPhone();

      await user.type(answerField(), '4{Enter}');
      await findResult();

      expect(nextButton()).toHaveClass('animate-pulse-halo');
      expect(nextButton()).not.toHaveClass('pointer-coarse:animate-none');
    });

    it('glows Next as it does today once the keyboard has closed', async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();

      // Tapping elsewhere
      act(() => (keyboardHold() as HTMLElement).blur());

      expect(nextButton()).toHaveClass('pointer-coarse:animate-none');
    });

    it("keeps the keyboard for a missed card's Retry, letting it close on the summary after it", async () => {
      setupMocksWithStartSession();
      // The first card missed, coming back as a Retry at the end
      const grades = [
        { recallGrade: 'MISSED', retryItem: { id: 'retry-1' } },
        { recallGrade: 'NAILED', retryItem: null },
        { recallGrade: 'NAILED', retryItem: null },
      ];
      vi.mocked(trpc.study.submitAnswer.useMutation).mockReturnValue({
        mutate: vi.fn(),
        mutateAsync: vi.fn(({ userAnswer }: { userAnswer: string }) =>
          Promise.resolve({ id: 'attempt-1', userAnswer, ...grades.shift() }),
        ),
      } as unknown as ReturnType<typeof trpc.study.submitAnswer.useMutation>);
      touchScreen();
      const user = await start();
      const answerOnPhone = async (text: string) => {
        await waitFor(() => expect(answerField()).toHaveFocus());
        await user.type(answerField(), `${text}{Enter}`);
        await findResult();
        expect(document.activeElement).toBe(keyboardHold());
      };
      await answerOnPhone('5');
      await user.keyboard('{Enter}');
      await answerOnPhone('Paris');

      await user.keyboard('{Enter}');
      expect(await screen.findByText('Retry 1 of 1')).toBeInTheDocument();
      await answerOnPhone('4');
      await user.keyboard('{Enter}');

      await screen.findByRole('heading', { name: /session complete/i });
      expect(document.activeElement).not.toBe(keyboardHold());
    });

    it('lets the keyboard close on the summary after the last card', async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();
      await user.keyboard('{Enter}');
      await screen.findByText('Capital of France?');
      await waitFor(() => expect(answerField()).toHaveFocus());
      await user.type(answerField(), 'Paris{Enter}');
      await findResult();

      await user.keyboard('{Enter}');

      await screen.findByRole('heading', { name: /session complete/i });
      expect(document.activeElement).not.toBe(keyboardHold());
    });

    it('lets the keyboard close as the session is finished from a graded card', async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();

      // A tap that leaves focus where it was
      fireEvent.click(screen.getByRole('button', { name: /finish session/i }));

      await screen.findByRole('heading', { name: /session complete/i });
      expect(document.activeElement).not.toBe(keyboardHold());
    });

    it('lets the keyboard close as edit mode opens on a graded card', async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();

      fireEvent.click(screen.getByRole('button', { name: 'Edit card' }));

      expect(document.activeElement).not.toBe(keyboardHold());
    });

    it('lets the keyboard close as the learner goes back to an earlier card', async () => {
      const user = await startOnPhone();
      await user.type(answerField(), '4{Enter}');
      await findResult();

      fireEvent.click(screen.getByRole('button', { name: 'Previous' }));

      await waitFor(() =>
        expect(document.activeElement).not.toBe(keyboardHold()),
      );
    });

    it('lines the graded card up with the keyboard still open', async () => {
      const phone = phoneViewport();
      const user = await startOnPhone();
      phone.openKeyboard(340);
      // Once the pass lining the card up as the keyboard opened is over
      await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
      const now = performance.now();
      vi.spyOn(performance, 'now').mockReturnValue(now + 5000);
      const lineUps = cardLineUps();

      await user.type(answerField(), '4{Enter}');
      await findResult();

      expect(lineUps.count()).toBeGreaterThan(0);
    });

    it('lines the next card up again once Safari stops scrolling the page as its answer takes the keyboard', async () => {
      const phone = phoneViewport();
      const user = await startOnPhone();
      phone.openKeyboard(340);
      await user.type(answerField(), '4{Enter}');
      await findResult();
      // Long after the keyboard opened
      const now = performance.now();
      vi.spyOn(performance, 'now').mockReturnValue(now + 5000);
      await user.keyboard('{Enter}');
      await screen.findByText('Capital of France?');
      const lineUps = cardLineUps();

      phone.scroll({ offsetTop: 181 });

      await waitFor(() => expect(lineUps.count()).toBeGreaterThan(0));
    });

    it('moves focus to Next on a graded card on a tablet, as with a mouse', async () => {
      setupMocksWithStartSession();
      tabletScreen();
      const user = await start();

      await user.type(answerField(), '4{Enter}');
      await findResult();

      await waitFor(() => expect(nextButton()).toHaveFocus());
    });
  });

  it('leaves a tablet as it is with its keyboard open', async () => {
    setupMocksWithStartSession();
    tabletScreen();
    const phone = phoneViewport();
    await start();

    phone.openKeyboard(500);

    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(cardFace().getAttribute('style') ?? '').not.toContain('max-height');
  });

  it('leaves the screen as it is with no keyboard open', async () => {
    setupMocksWithStartSession();
    phoneViewport();
    const lineUps = cardLineUps();
    await start();

    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(cardFace().getAttribute('style') ?? '').not.toContain('max-height');
    expect(lineUps.count()).toBe(0);
  });
});

describe("a long front fitted in the card's 3:2 shape (#142)", () => {
  /**
   * jsdom lays nothing out, so each face is 358px wide, as on a 390px
   * phone, making the card 239px tall, and the main text takes the height
   * given for its font size, text-3xl's (1.875rem) when it has none of its
   * own. jsdom gives the face no padding.
   */
  function layOut(textHeights: Record<string, number>) {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.hasAttribute('data-card-face') ? 358 : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute('data-card-part') !== 'text') return 0;
        return textHeights[this.style.fontSize || '1.875rem'] ?? 0;
      },
    );
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function start() {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await screen.findByRole('textbox');
    // Once the title card has slid away
    await waitFor(() =>
      expect(document.querySelectorAll('[data-card-part="text"]')).toHaveLength(
        1,
      ),
    );
    return user;
  }

  const frontText = () => screen.getAllByText('What is 2+2?')[0];

  it('steps the text down a size at a time to the largest that fits the card', async () => {
    layOut({ '1.875rem': 324, '1.5rem': 288, '1.25rem': 224, '1rem': 168 });

    await start();

    expect(frontText()).toHaveStyle({
      fontSize: '1.25rem',
      lineHeight: '1.75rem',
    });
  });

  it('keeps text that fits at text-3xl at its own size', async () => {
    layOut({ '1.875rem': 108 });

    await start();

    expect(frontText().getAttribute('style') ?? '').not.toContain('font-size');
  });

  it('leaves text too long for the smallest size at text-base, and lets the card grow', async () => {
    layOut({
      '1.875rem': 600,
      '1.5rem': 500,
      '1.25rem': 400,
      '1.125rem': 350,
      '1rem': 300,
    });

    await start();

    expect(frontText()).toHaveStyle({ fontSize: '1rem', lineHeight: '1.5rem' });
    const face = frontText().closest('[data-card-face]')!;
    expect(face.getAttribute('style') ?? '').not.toContain('max-height');
  });
});

describe("a long answer fitted in the card's 3:2 shape (#149)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * jsdom lays nothing out, so each face is 358px wide, as on a 390px
   * phone, making the card 239px tall, with no padding; each face's main
   * text takes the height given for its font size, text-3xl's (1.875rem)
   * when it has none of its own, the front's always one line, and the
   * back's grade, actions and notes take `below` under its answer.
   */
  function layOut(answerHeights: Record<string, number>, below: number) {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.hasAttribute('data-card-face') ? 358 : 0;
      },
    );
    const textHeight = (el: Element | null) => {
      if (!(el instanceof HTMLElement)) return 0;
      if (!el.closest('[data-testid="correct-answer"]')) return 36;
      return answerHeights[el.style.fontSize || '1.875rem'] ?? 0;
    };
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        const text = this.querySelector('[data-card-part="text"]');
        if (this.getAttribute('data-card-part') === 'text') {
          return textHeight(this);
        }
        if (this.hasAttribute('data-card-anchor')) return textHeight(text);
        if (this.getAttribute('data-testid') === 'correct-answer') {
          return textHeight(text) + below;
        }
        return 0;
      },
    );
  }

  async function answer() {
    setupMocksWithStartSession();
    const user = userEvent.setup();
    renderStudyPage();
    await user.click(screen.getByRole('button', { name: /test deck/i }));
    await user.type(await screen.findByRole('textbox'), '4{Enter}');
    await findResult();
    return screen
      .getByTestId('correct-answer')
      .querySelector('[data-card-part="text"]')!;
  }

  it("steps the answer down to the largest size at which it and what's below it fit the card", async () => {
    // Without the 80px below, 216px would fit at text-3xl; with it, 160px
    // at text-2xl ends 1px past the card
    layOut({ '1.875rem': 216, '1.5rem': 160, '1.25rem': 140, '1rem': 96 }, 80);

    expect(await answer()).toHaveStyle({
      fontSize: '1.25rem',
      lineHeight: '1.75rem',
    });
  });

  it('keeps a short answer at text-3xl', async () => {
    layOut({ '1.875rem': 36 }, 80);

    const text = await answer();

    expect(text.getAttribute('style') ?? '').not.toContain('font-size');
  });

  it('leaves an answer too long for the smallest size at text-base, and lets the card grow', async () => {
    layOut(
      {
        '1.875rem': 400,
        '1.5rem': 350,
        '1.25rem': 300,
        '1.125rem': 280,
        '1rem': 240,
      },
      80,
    );

    const text = await answer();

    expect(text).toHaveStyle({ fontSize: '1rem', lineHeight: '1.5rem' });
    const face = text.closest('[data-card-face]')!;
    expect(face.getAttribute('style') ?? '').not.toContain('max-height');
  });
});
