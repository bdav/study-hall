/**
 * For a field where the learner types an answer to be graded (#147): a
 * phone neither capitalises, autocorrects nor spell-checks it, so what's
 * typed is what's saved, and a right answer in another language is never
 * corrected into a wrong one before it's checked.
 */
export const TYPED_ANSWER = {
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
} as const;
