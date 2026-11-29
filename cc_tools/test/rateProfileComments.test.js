import test from 'node:test';
import assert from 'node:assert/strict';
import { countRatingCommentUse, normalizeRatingComments, pickRatingComment, ratingScoreValue } from '../src/rateProfileComments.js';

test('se guardan los comentarios con texto y se conserva el contador guardado', () => {
  const previous = [{ id: 'a', text: 'Perfecto', usageCount: 3 }];
  const saved = normalizeRatingComments([
    { id: 'a', text: ' Perfecto ', usageCount: 0 },
    { id: 'b', text: 'Muy bien' },
    { id: 'c', text: '   ' },
    { id: 'a', text: 'duplicado' }
  ], previous);
  assert.deepEqual(saved, [
    { id: 'a', text: 'Perfecto', usageCount: 3 },
    { id: 'b', text: 'Muy bien', usageCount: 0 }
  ]);
});

test('se usa el comentario menos usado y su contador sube al usarlo', () => {
  const comments = [{ id: 'a', text: 'A', usageCount: 2 }, { id: 'b', text: 'B', usageCount: 1 }, { id: 'c', text: 'C', usageCount: 1 }];
  assert.equal(pickRatingComment(comments).id, 'b');
  assert.equal(pickRatingComment([]), null);
  assert.deepEqual(countRatingCommentUse(comments, 'b').map((item) => item.usageCount), [2, 2, 1]);
});

test('las estrellas van de 1 a 5; un valor no válido vuelve a 5', () => {
  assert.equal(ratingScoreValue(3), 3);
  assert.equal(ratingScoreValue('1'), 1);
  assert.equal(ratingScoreValue(0), 5);
  assert.equal(ratingScoreValue(9), 5);
  assert.equal(ratingScoreValue(undefined), 5);
});
