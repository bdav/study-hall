import { act, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { TutorPanel } from './TutorPanel';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  phoneKeyboard,
  recordScrollsIntoView,
} from '@/test-helpers/phoneKeyboard';
import { trpc } from '@/lib/trpc';

const mockAsk = vi.fn();
const mockInvalidate = vi.fn();
const mockStartThread = vi.fn();

vi.mock('@/lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(() => ({
      client: { tutor: { ask: { mutate: mockAsk } } },
      tutor: { thread: { invalidate: mockInvalidate } },
    })),
    tutor: {
      thread: { useQuery: vi.fn() },
      startThread: { useMutation: vi.fn() },
    },
  },
}));

type ThreadQuery = ReturnType<typeof trpc.tutor.thread.useQuery>;
type StartThreadMutation = ReturnType<
  typeof trpc.tutor.startThread.useMutation
>;
type StartThreadOptions = Parameters<
  typeof trpc.tutor.startThread.useMutation
>[0];
type Messages = { role: 'LEARNER' | 'TUTOR'; content: string }[];

function threadData(threadId: string | null, messages: Messages) {
  return {
    data: {
      messages: messages.map((message, index) => ({
        id: `${threadId}-message-${index}`,
        createdAt: '2026-10-28T09:00:00.000Z',
        ...message,
      })),
    },
    isLoading: false,
    isError: false,
  };
}

/** The current thread, the version's only one, or none while it's empty. */
function mockThread(messages: Messages) {
  const threads =
    messages.length > 0 ? [{ id: 'thread-1', number: 1, isCurrent: true }] : [];
  const query = threadData(threads[0]?.id ?? null, messages);
  vi.mocked(trpc.tutor.thread.useQuery).mockReturnValue({
    ...query,
    data: { ...query.data, threads },
  } as unknown as ThreadQuery);
}

/** Several threads, by id, the first the current one. */
function mockThreads(byId: Record<string, Messages>) {
  const ids = Object.keys(byId);
  const threads = ids.map((id, index) => ({
    id,
    number: ids.length - index,
    isCurrent: index === 0,
  }));
  vi.mocked(trpc.tutor.thread.useQuery).mockImplementation((input) => {
    const id = (input as { threadId?: string }).threadId ?? ids[0];
    const query = threadData(id, byId[id]);
    return {
      ...query,
      data: { ...query.data, threads },
    } as unknown as ThreadQuery;
  });
}

type Deferred = {
  promise: Promise<string | null>;
  resolve: (piece: string | null) => void;
  reject: (error: Error) => void;
};

function deferred(): Deferred {
  let resolve!: Deferred['resolve'];
  let reject!: Deferred['reject'];
  const promise = new Promise<string | null>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A streamed reply whose pieces the test hands out one at a time. */
function controlledReply() {
  const pieces: Deferred[] = [];
  const next = (index: number) => (pieces[index] ??= deferred());
  let sent = 0;
  return {
    stream: (async function* () {
      for (let index = 0; ; index++) {
        const piece = await next(index).promise;
        if (piece === null) return;
        yield piece;
      }
    })(),
    send: (piece: string) => next(sent++).resolve(piece),
    end: () => next(sent++).resolve(null),
    fail: (error: Error) => next(sent++).reject(error),
  };
}

/** Renders the panel with the tooltip provider the app gives it. */
function renderPanel(panel: ReactElement) {
  return render(panel, { wrapper: TooltipProvider });
}

function messageList() {
  return within(screen.getByRole('list', { name: 'Messages' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockInvalidate.mockResolvedValue(undefined);
  vi.mocked(trpc.tutor.startThread.useMutation).mockImplementation(
    (options: StartThreadOptions) =>
      ({
        mutate: (input: { lessonId: string }) => {
          mockStartThread(input);
          options?.onSuccess?.(
            { id: 'thread-new', number: 2 },
            input,
            undefined,
            {} as never,
          );
        },
        isPending: false,
      }) as unknown as StartThreadMutation,
  );
});

describe('TutorPanel', () => {
  it('restores the thread when the lesson is reopened', () => {
    mockThread([
      { role: 'LEARNER', content: 'What does ciao mean?' },
      { role: 'TUTOR', content: 'What do you think it means?' },
    ]);

    renderPanel(<TutorPanel lessonId="lesson-1" />);

    const items = messageList().getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('You');
    expect(items[0]).toHaveTextContent('What does ciao mean?');
    expect(items[1]).toHaveTextContent('Tutor');
    expect(items[1]).toHaveTextContent('What do you think it means?');
  });

  it('keeps the thread on screen, marked busy, while another loads', () => {
    vi.mocked(trpc.tutor.thread.useQuery).mockReturnValue({
      ...threadData('thread-1', [
        { role: 'LEARNER', content: 'What does ciao mean?' },
      ]),
      isPlaceholderData: true,
    } as unknown as ThreadQuery);

    renderPanel(<TutorPanel lessonId="lesson-1" />);

    const messages = screen.getByRole('list', { name: 'Messages' });
    expect(messages).toHaveTextContent('What does ciao mean?');
    expect(messages).toHaveAttribute('aria-busy', 'true');
    expect(messages).toHaveClass('opacity-60');
    expect(trpc.tutor.thread.useQuery).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ placeholderData: expect.any(Function) }),
    );
  });

  it("doesn't offer a new thread on what a kept thread shows", () => {
    vi.mocked(trpc.tutor.thread.useQuery).mockReturnValue({
      ...threadData('thread-1', [
        { role: 'LEARNER', content: 'What does ciao mean?' },
      ]),
      isPlaceholderData: true,
    } as unknown as ThreadQuery);

    renderPanel(<TutorPanel lessonId="lesson-1" />);

    expect(screen.getByRole('button', { name: 'New thread' })).toBeDisabled();
  });

  it('invites a first question while the thread is empty', () => {
    mockThread([]);

    renderPanel(<TutorPanel lessonId="lesson-1" />);

    expect(
      screen.getByText(/ask about anything in this lesson/i),
    ).toBeVisible();
  });

  it('shows the reply as it streams in, then the stored thread', async () => {
    const user = userEvent.setup();
    mockThread([]);
    const reply = controlledReply();
    mockAsk.mockReturnValue(Promise.resolve(reply.stream));
    renderPanel(<TutorPanel lessonId="lesson-1" />);

    await user.type(
      screen.getByLabelText('Message the tutor'),
      'What does ciao mean?{Enter}',
    );

    expect(mockAsk).toHaveBeenCalledWith({
      lessonId: 'lesson-1',
      message: 'What does ciao mean?',
    });
    expect(screen.getByLabelText('Message the tutor')).toHaveValue('');
    expect(
      await messageList().findByText('What does ciao mean?'),
    ).toBeVisible();

    reply.send('What do ');
    expect(await messageList().findByText('What do')).toBeVisible();
    reply.send('you think?');
    expect(await messageList().findByText('What do you think?')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    // Refetching the thread brings back the exchange as stored
    mockInvalidate.mockImplementation(async () =>
      mockThread([
        { role: 'LEARNER', content: 'What does ciao mean?' },
        { role: 'TUTOR', content: 'What do you think?' },
      ]),
    );
    reply.end();
    await vi.waitFor(() =>
      expect(mockInvalidate).toHaveBeenCalledWith({ lessonId: 'lesson-1' }),
    );
    await user.type(screen.getByLabelText('Message the tutor'), 'Hello');
    expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled();
    expect(messageList().getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows the stored exchange after the panel closes and reopens mid-reply', async () => {
    const user = userEvent.setup();
    mockThread([]);
    const reply = controlledReply();
    // As the real link does, aborting ends the stream with an error
    mockAsk.mockImplementation(
      (_input: unknown, { signal }: { signal?: AbortSignal } = {}) => {
        signal?.addEventListener('abort', () =>
          reply.fail(new Error('aborted')),
        );
        return Promise.resolve(reply.stream);
      },
    );
    const { unmount } = renderPanel(<TutorPanel lessonId="lesson-1" />);
    await user.type(
      screen.getByLabelText('Message the tutor'),
      'What does ciao mean?{Enter}',
    );
    reply.send('What do ');
    await messageList().findByText('What do');

    unmount();
    reply.send('you think?');
    reply.end();

    // The thread reopened before the reply was stored is refreshed with it
    await vi.waitFor(() =>
      expect(mockInvalidate).toHaveBeenCalledWith({ lessonId: 'lesson-1' }),
    );
  });

  it('sends the exercise the learner is on with the message, and says the tutor can see it', async () => {
    const user = userEvent.setup();
    mockThread([]);
    const reply = controlledReply();
    mockAsk.mockReturnValue(Promise.resolve(reply.stream));
    renderPanel(
      <TutorPanel
        lessonId="lesson-1"
        exercise={{ id: 'exercise-3', number: 3 }}
      />,
    );

    expect(
      screen.getByText('The tutor can see exercise 3 and your answers.'),
    ).toBeVisible();

    await user.type(
      screen.getByLabelText('Message the tutor'),
      'Why was mine wrong?{Enter}',
    );

    expect(mockAsk).toHaveBeenCalledWith({
      lessonId: 'lesson-1',
      message: 'Why was mine wrong?',
      exerciseId: 'exercise-3',
    });
  });

  it("doesn't mention an exercise when the learner isn't on one", () => {
    mockThread([]);

    renderPanel(<TutorPanel lessonId="lesson-1" />);

    expect(screen.queryByText(/can see exercise/)).not.toBeInTheDocument();
  });

  it('keeps a Shift+Enter line break in the message', async () => {
    const user = userEvent.setup();
    mockThread([]);
    renderPanel(<TutorPanel lessonId="lesson-1" />);

    await user.type(
      screen.getByLabelText('Message the tutor'),
      'Line one{Shift>}{Enter}{/Shift}Line two',
    );

    expect(mockAsk).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message the tutor')).toHaveValue(
      'Line one\nLine two',
    );
  });

  it('says why a reply failed and gives the message back to send again', async () => {
    const user = userEvent.setup();
    mockThread([]);
    const reply = controlledReply();
    mockAsk.mockReturnValue(Promise.resolve(reply.stream));
    renderPanel(<TutorPanel lessonId="lesson-1" />);

    await user.type(
      screen.getByLabelText('Message the tutor'),
      'What does ciao mean?{Enter}',
    );
    reply.send('What do ');
    reply.fail(new Error("The AI didn't produce a usable answer."));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The AI didn't produce a usable answer.",
    );
    expect(screen.getByLabelText('Message the tutor')).toHaveValue(
      'What does ciao mean?',
    );
    expect(messageList().queryByText('What do')).not.toBeInTheDocument();
  });

  describe('threads', () => {
    it('starts a new thread, then shows it', async () => {
      const user = userEvent.setup();
      mockThread([
        { role: 'LEARNER', content: 'What does ciao mean?' },
        { role: 'TUTOR', content: 'What do you think it means?' },
      ]);
      renderPanel(<TutorPanel lessonId="lesson-1" />);

      await user.click(screen.getByRole('button', { name: 'New thread' }));

      expect(mockStartThread).toHaveBeenCalledWith({ lessonId: 'lesson-1' });
      expect(mockInvalidate).toHaveBeenCalledWith({ lessonId: 'lesson-1' });
    });

    it('names New thread in a tooltip, the button showing only its icon', async () => {
      const user = userEvent.setup();
      mockThread([{ role: 'LEARNER', content: 'Hi' }]);
      renderPanel(<TutorPanel lessonId="lesson-1" />);
      const button = screen.getByRole('button', { name: 'New thread' });
      expect(button).toHaveTextContent('');

      await user.hover(button);

      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'New thread',
      );
    });

    it("can't start a new thread while the current one is empty", () => {
      mockThread([]);

      renderPanel(<TutorPanel lessonId="lesson-1" />);

      expect(screen.getByRole('button', { name: 'New thread' })).toBeDisabled();
    });

    it("doesn't offer a choice of threads while there is only one", () => {
      mockThread([{ role: 'LEARNER', content: 'Hi' }]);

      renderPanel(<TutorPanel lessonId="lesson-1" />);

      expect(
        screen.queryByRole('combobox', { name: 'Thread' }),
      ).not.toBeInTheDocument();
    });

    it('reads an earlier thread, read only, and goes back to the current one', async () => {
      const user = userEvent.setup();
      mockThreads({
        'thread-2': [{ role: 'LEARNER', content: 'Fresh start' }],
        'thread-1': [
          { role: 'LEARNER', content: 'What does ciao mean?' },
          { role: 'TUTOR', content: 'What do you think it means?' },
        ],
      });
      renderPanel(
        <TutorPanel
          lessonId="lesson-1"
          exercise={{ id: 'exercise-3', number: 3 }}
        />,
      );
      const picker = screen.getByRole('combobox', { name: 'Thread' });
      expect(picker).toHaveTextContent('Thread 2 (current)');

      await user.click(picker);
      expect(
        screen.getAllByRole('option').map((option) => option.textContent),
      ).toEqual(['Thread 2 (current)', 'Thread 1']);
      await user.click(screen.getByRole('option', { name: 'Thread 1' }));

      expect(vi.mocked(trpc.tutor.thread.useQuery).mock.lastCall?.[0]).toEqual({
        lessonId: 'lesson-1',
        threadId: 'thread-1',
      });
      expect(
        messageList().getByText('What do you think it means?'),
      ).toBeVisible();
      expect(messageList().queryByText('Fresh start')).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText('Message the tutor'),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/can see exercise/)).not.toBeInTheDocument();
      expect(screen.getByText(/the tutor doesn’t see it/i)).toBeVisible();

      await user.click(
        screen.getByRole('button', { name: 'Back to the current thread' }),
      );

      expect(messageList().getByText('Fresh start')).toBeVisible();
      expect(screen.getByLabelText('Message the tutor')).toBeVisible();
    });

    it('shows the new thread after starting one from an earlier thread', async () => {
      const user = userEvent.setup();
      mockThreads({
        'thread-2': [{ role: 'LEARNER', content: 'Fresh start' }],
        'thread-1': [{ role: 'LEARNER', content: 'Long ago' }],
      });
      renderPanel(<TutorPanel lessonId="lesson-1" />);
      await user.click(screen.getByRole('combobox', { name: 'Thread' }));
      await user.click(screen.getByRole('option', { name: 'Thread 1' }));

      await user.click(screen.getByRole('button', { name: 'New thread' }));

      expect(vi.mocked(trpc.tutor.thread.useQuery).mock.lastCall?.[0]).toEqual({
        lessonId: 'lesson-1',
      });
    });
  });

  describe("in its drawer above a phone's keyboard (#144)", () => {
    let keyboard: ReturnType<typeof phoneKeyboard>;
    beforeEach(() => {
      keyboard = phoneKeyboard();
    });
    afterEach(() => {
      keyboard.restore();
      vi.restoreAllMocks();
    });

    function renderDrawer() {
      return renderPanel(
        <Sheet open>
          <SheetContent side="right">
            <SheetTitle>Tutor</SheetTitle>
            <SheetDescription>Ask about the lesson</SheetDescription>
            <TutorPanel lessonId="lesson-1" inDrawer />
          </SheetContent>
        </Sheet>,
      );
    }

    /** The thread's list, given a height of its own, as jsdom has none. */
    function scrollableMessages(scrollHeight: number) {
      const list = screen.getByRole('list', { name: 'Messages' });
      let scrollTop = 0;
      Object.defineProperty(list, 'scrollHeight', { value: scrollHeight });
      Object.defineProperty(list, 'scrollTop', {
        get: () => scrollTop,
        set: (value: number) => (scrollTop = value),
      });
      return list;
    }

    it('fits the drawer in the room above the keyboard, its latest messages in view', () => {
      mockThread([
        { role: 'LEARNER', content: 'What does ciao mean?' },
        { role: 'TUTOR', content: 'What do you think it means?' },
      ]);
      renderDrawer();
      const list = scrollableMessages(900);
      const scrolls = recordScrollsIntoView();

      keyboard.open(340);

      const drawer = screen.getByRole('dialog');
      expect(drawer).toHaveAttribute('data-keyboard-fit');
      expect(drawer.style.getPropertyValue('--keyboard-room')).toBe('340px');
      expect(list.scrollTop).toBe(900);
      expect(scrolls().at(-1)).toEqual({
        element: drawer,
        options: { block: 'start' },
      });

      keyboard.close();
      expect(drawer).not.toHaveAttribute('data-keyboard-fit');
    });

    it("brings the message box into view as the keyboard opens for it, then the drawer's header", () => {
      mockThread([]);
      renderDrawer();
      const box = screen.getByLabelText('Message the tutor');
      // Focused as it's tapped, before the keyboard has opened
      act(() => box.focus());
      const scrolls = recordScrollsIntoView();

      keyboard.open(340);

      expect(scrolls()).toEqual([
        { element: box, options: { block: 'nearest' } },
        { element: screen.getByRole('dialog'), options: { block: 'start' } },
      ]);
    });
  });
});
