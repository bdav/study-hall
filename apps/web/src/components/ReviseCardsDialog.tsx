import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from 'api/app';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  glassDialogClassName,
  glassInputClassName,
  tallDialogBodyClassName,
  tallDialogClassName,
  tallDialogFooterClassName,
  tallDialogHeaderClassName,
} from '@/lib/utils';

/** A proposed change to one card, with the card as it is. */
export type CardChange =
  inferRouterOutputs<AppRouter>['deck']['proposeRevision']['changes'][number];

/** A change of the proposal being refined, as the learner left it. */
export type RefiningChange = NonNullable<
  inferRouterInputs<AppRouter>['deck']['proposeRevision']['refining']
>['changes'][number];

/** The longest instruction, or follow-up instruction, the API takes. */
export const MAX_INSTRUCTION_LENGTH = 1000;

/** The changes the learner approved, each edit giving only what it changes. */
export interface ApprovedRevision {
  edits: { cardId: string; front?: string; canonicalAnswer?: string }[];
  deletions: string[];
}

interface ReviseCardsDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (revision: ApprovedRevision) => void;
  /** Proposes again from a follow-up instruction and the proposal as left. */
  onRefine: (instruction: string, changes: RefiningChange[]) => void;
  isPending: boolean;
  isRefining: boolean;
  /** Why the last round of refining failed, if it did. */
  refineError: string | null;
  /** The learner's instructions the changes were proposed from, oldest first. */
  instructions: string[];
  changes: CardChange[];
  /** The model's note on what it couldn't do, such as add cards. */
  note: string | null;
}

/** A proposed change as the learner has it: ticked or not, and as edited. */
interface Row {
  change: CardChange;
  selected: boolean;
  front: string;
  canonicalAnswer: string;
}

/** What an edit row changes, as typed; nothing when put back as it was. */
function editOf(row: Row) {
  const { cardId, before } = row.change;
  const front = row.front.trim();
  const canonicalAnswer = row.canonicalAnswer.trim();
  return {
    cardId,
    ...(front !== before.front && { front }),
    ...(canonicalAnswer !== before.canonicalAnswer && { canonicalAnswer }),
  };
}

function changesSomething(row: Row) {
  const edit = editOf(row);
  return edit.front !== undefined || edit.canonicalAnswer !== undefined;
}

/** Whether a row is a change that would be applied. */
function isApplied(row: Row) {
  return (
    row.selected && (row.change.action === 'DELETE' || changesSomething(row))
  );
}

/**
 * A row as the model is told of it when refining: as the learner left it,
 * ticked or not. A field left blank on an unticked edit, which applying
 * ignores, goes as the model proposed it.
 */
function refiningChangeOf(row: Row): RefiningChange {
  const { change, selected: included } = row;
  return change.action === 'EDIT'
    ? {
        cardId: change.cardId,
        action: 'EDIT',
        front: row.front.trim() || change.after.front,
        canonicalAnswer:
          row.canonicalAnswer.trim() || change.after.canonicalAnswer,
        included,
      }
    : { cardId: change.cardId, action: 'DELETE', included };
}

function isComplete(row: Row) {
  return row.front.trim() !== '' && row.canonicalAnswer.trim() !== '';
}

/**
 * The box of an After field's text, which a Before line shares, so its text
 * is level with the text in the field beside it, and its front and answer
 * read as two lines apart where they stack.
 */
const lineBoxClassName = 'border-b-2 py-1';

/** An After field that wraps and grows with its text, kept to one line. */
function AfterField(props: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
}) {
  return (
    <textarea
      rows={1}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      aria-label={props.label}
      className={`field-sizing-content w-full resize-none px-2.5 text-base outline-none pointer-coarse:min-h-touch md:text-sm ${lineBoxClassName} ${glassInputClassName} ${props.className ?? ''}`}
    />
  );
}

/**
 * A Before line, boxed as an After field is, without its look; its text the
 * field's size where the two sit side by side, from sm to md.
 */
const beforeLineClassName = `min-w-0 break-words border-transparent text-sm sm:max-md:text-base ${lineBoxClassName}`;

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The preview of a revision of a deck's cards (ADR-0007): each edit as
 * before and after, editable, and each deletion. The learner unticks the
 * changes they don't want; nothing changes until they apply the rest. An
 * edit resets its card's progress (ADR-0004), so the preview counts them.
 * Refine proposes again from a follow-up instruction, as many times as the
 * learner likes; a new proposal comes with a new dialog, so the parent
 * keys it by round.
 */
export function ReviseCardsDialog({
  open,
  onClose,
  onConfirm,
  onRefine,
  isPending,
  isRefining,
  refineError,
  instructions,
  changes,
  note,
}: ReviseCardsDialogProps) {
  const instructionsId = useId();
  const [isRefineOpen, setIsRefineOpen] = useState(false);
  const [refinement, setRefinement] = useState('');
  const [rows, setRows] = useState<Row[]>(() =>
    changes.map((change) => ({
      change,
      selected: true,
      ...(change.action === 'EDIT' ? change.after : change.before),
    })),
  );

  const applied = rows.filter(isApplied);
  const edits = applied.filter((row) => row.change.action === 'EDIT');
  const complete = edits.every(isComplete);
  const canRefine = refinement.trim() !== '' && complete;
  const isBusy = isPending || isRefining;

  function updateRow(index: number, change: Partial<Omit<Row, 'change'>>) {
    setRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...change } : row)),
    );
  }

  function handleConfirm() {
    onConfirm({
      edits: edits.map(editOf),
      deletions: applied
        .filter((row) => row.change.action === 'DELETE')
        .map((row) => row.change.cardId),
    });
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent
        className={`sm:max-w-2xl ${tallDialogClassName} ${glassDialogClassName}`}
        showCloseButton={false}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader className={tallDialogHeaderClassName}>
          <DialogTitle className="text-white">Revise cards</DialogTitle>
          <DialogDescription className="text-white/70">
            Untick the changes you don't want, or edit them first. Nothing
            changes until you apply them.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm">
          <p id={instructionsId} className="text-xs text-white/50">
            {instructions.length === 1
              ? 'Your instruction'
              : 'Your instructions'}
          </p>
          <ol
            aria-labelledby={instructionsId}
            className={`space-y-1 text-white/80 ${instructions.length > 1 ? 'list-decimal pl-5' : ''}`}
          >
            {instructions.map((instruction, i) => (
              <li key={i} className="whitespace-pre-wrap break-words">
                {instruction}
              </li>
            ))}
          </ol>
        </div>
        {note && <p className="text-sm text-white/80">{note}</p>}

        <ol className={`space-y-3 py-2 ${tallDialogBodyClassName}`}>
          {rows.map((row, i) => {
            const n = i + 1;
            const { action, cardId, before } = row.change;
            const clearedVariants =
              action === 'EDIT' &&
              row.canonicalAnswer.trim() !== before.canonicalAnswer
                ? before.acceptedVariants.length
                : 0;
            return (
              <li
                key={cardId}
                data-testid="card-change"
                className="flex gap-3 rounded-lg border border-white/15 bg-white/5 p-3"
              >
                <label className="touch-target mt-1 flex size-4 shrink-0">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    onChange={(e) =>
                      updateRow(i, { selected: e.target.checked })
                    }
                    aria-label={`Include change ${n}`}
                    className="size-4 accent-white"
                  />
                </label>
                {action === 'DELETE' ? (
                  <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0 text-sm">
                      <p className="text-xs text-white/50">Delete</p>
                      <p className="break-words text-white/80 line-through">
                        {before.front}
                      </p>
                      <p className="break-words text-white/60 line-through">
                        {before.canonicalAnswer}
                      </p>
                    </div>
                  </div>
                ) : (
                  // Stacked below sm, Before above After; from sm, row by
                  // row, each Before line level with its After field.
                  <div className="grid min-w-0 flex-1 grid-cols-1 items-start sm:grid-cols-2 sm:gap-x-3">
                    <p className="text-xs text-white/50 sm:col-start-1 sm:row-start-1">
                      Before
                    </p>
                    <p
                      className={`${beforeLineClassName} text-white/80 sm:col-start-1 sm:row-start-2`}
                    >
                      {before.front}
                    </p>
                    <p
                      className={`${beforeLineClassName} text-white/60 sm:col-start-1 sm:row-start-3`}
                    >
                      {before.canonicalAnswer}
                    </p>
                    <p className="mt-3 text-xs text-white/50 sm:col-start-2 sm:row-start-1 sm:mt-0">
                      After
                    </p>
                    <AfterField
                      value={row.front}
                      onChange={(front) => updateRow(i, { front })}
                      label={`Change ${n} front`}
                      className="sm:col-start-2 sm:row-start-2"
                    />
                    <AfterField
                      value={row.canonicalAnswer}
                      onChange={(canonicalAnswer) =>
                        updateRow(i, { canonicalAnswer })
                      }
                      label={`Change ${n} answer`}
                      className="sm:col-start-2 sm:row-start-3"
                    />
                    {clearedVariants > 0 && (
                      <p className="mt-1 text-xs text-white/50 sm:col-start-2 sm:row-start-4">
                        Clears{' '}
                        {plural(
                          clearedVariants,
                          'accepted variant',
                          'accepted variants',
                        )}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {rows.length === 0 && !note && (
          <p className="py-4 text-center text-sm text-white/70">
            No cards need changing.
          </p>
        )}

        {edits.length > 0 && (
          <p className="text-sm text-white/70">
            {edits.length === 1
              ? '1 card will have its progress reset'
              : `${edits.length} cards will have their progress reset`}
            : a new front or answer starts a card afresh, keeping your past
            answers.
          </p>
        )}

        {isRefineOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canRefine)
                onRefine(refinement.trim(), rows.map(refiningChangeOf));
            }}
          >
            <textarea
              aria-label="Refinement"
              value={refinement}
              onChange={(e) => setRefinement(e.target.value)}
              maxLength={MAX_INSTRUCTION_LENGTH}
              rows={2}
              autoFocus
              placeholder="Say what to change about these changes"
              className={`w-full rounded-lg border px-2.5 py-1.5 text-base outline-none md:text-sm ${glassInputClassName}`}
            />
            <div className="mt-1 flex items-center justify-between gap-3">
              <p className="text-sm text-destructive">{refineError}</p>
              <div className="flex shrink-0 items-center gap-3">
                <span className="text-xs text-white/50">
                  {refinement.length}/{MAX_INSTRUCTION_LENGTH}
                </span>
                <Button
                  type="submit"
                  disabled={!canRefine || isBusy}
                  className="bg-white/20 text-white hover:bg-white/30"
                >
                  {isRefining && <Loader2 className="size-4 animate-spin" />}
                  {isRefining ? 'Proposing again…' : 'Propose again'}
                </Button>
              </div>
            </div>
          </form>
        )}

        <DialogFooter
          className={`border-white/20 bg-white/5 ${tallDialogFooterClassName}`}
        >
          <Button
            variant="outline"
            onClick={onClose}
            disabled={isBusy}
            className="border-white/20 bg-white/10 text-white hover:bg-white/20"
          >
            Cancel
          </Button>
          <Button
            variant="outline"
            onClick={() => setIsRefineOpen((isOpen) => !isOpen)}
            aria-expanded={isRefineOpen}
            disabled={isBusy}
            className="border-white/20 bg-white/10 text-white hover:bg-white/20"
          >
            Refine
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={applied.length === 0 || !complete || isBusy}
            className="bg-white/20 text-white hover:bg-white/30"
          >
            {isPending
              ? 'Applying...'
              : `Apply ${plural(applied.length, 'change', 'changes')}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
