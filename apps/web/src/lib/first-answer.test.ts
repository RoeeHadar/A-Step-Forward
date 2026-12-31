import { expect, it, vi } from 'vitest';
import { firstAnswers } from './first-answer';

it('sends the first answer after a view was picked, once for each screen', () => {
  const send = vi.fn();
  const answer = firstAnswers(send);
  answer(1, 'graph', false);
  answer(1, 'words', true);
  answer(2, 'words', true);
  expect(send.mock.calls).toEqual([
    [1, 'graph', false],
    [2, 'words', true],
  ]);
});

it('does not count a second try, also when the view is picked only then', () => {
  const send = vi.fn();
  const answer = firstAnswers(send);
  answer(1, null, false);
  answer(1, 'graph', true);
  expect(send).not.toHaveBeenCalled();
});
