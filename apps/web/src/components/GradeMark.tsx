import { Check, CheckCheck, Contrast, RotateCcw } from 'lucide-react';
import {
  recallGradeColors,
  recallGradeLabels,
  type RecallGrade,
} from '@/lib/recallGrades';

const icons = {
  MISSED: RotateCcw,
  PARTIALLY_CORRECT: Contrast,
  GOOD: Check,
  NAILED: CheckCheck,
} satisfies Record<RecallGrade, unknown>;

/**
 * A Recall Grade's icon in its colour, sized to the text around it: ↺ Needs
 * review, ◐ Partially correct, ✓ Good, ✓✓ Nailed it, so its shape says the
 * grade as well as its colour (#146).
 */
export function GradeIcon({
  grade,
  className = '',
}: {
  grade: RecallGrade;
  className?: string;
}) {
  const Icon = icons[grade];
  return (
    <Icon
      aria-hidden
      strokeWidth={2.5}
      className={`size-[1.1em] shrink-0 ${recallGradeColors[grade].icon} ${className}`}
    />
  );
}

/** A Recall Grade as its icon and label, in place of a coloured pill. */
export function GradeMark({
  grade,
  className = '',
}: {
  grade: RecallGrade;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium ${recallGradeColors[grade].label} ${className}`}
    >
      <GradeIcon grade={grade} />
      {recallGradeLabels[grade]}
    </span>
  );
}

/**
 * How many answers took a Recall Grade, as a column of the session
 * summary: the count large beside the grade's icon, the grade below it.
 */
export function GradeCount({
  grade,
  count,
}: {
  grade: RecallGrade;
  count: number;
}) {
  return (
    <li
      className={`max-w-24 min-w-0 flex-1 text-center ${recallGradeColors[grade].label}`}
    >
      <span className="flex items-center justify-center gap-1.5 text-xl font-semibold">
        <GradeIcon grade={grade} />
        {count}
      </span>{' '}
      <span className="mt-0.5 block text-xs leading-tight">
        {recallGradeLabels[grade]}
      </span>
    </li>
  );
}
