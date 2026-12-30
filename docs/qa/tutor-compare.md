# Are our chats better than a regular chatbot?

14 invented questions (`apps/web/src/evals/compare/cases.ts`). Each is answered twice
by the same free model: once through our chat, once with a one-line instruction and
nothing about the student. A person who knows the material reads both without knowing
which is ours.

## How to judge a pair

Read the note about the student first, then both replies. For each question write
A, B or same. "Same" is a good answer when you see no real difference.

1. Which one has fewer mistakes in the maths?
2. Which one is written in more natural Hebrew?
3. Which one fits this student's level and exam better?
4. Which one uses what is known about the student, without reciting it or inventing?
5. Which one makes the student think or practise, and not only read?
6. Which one is closer to the right length?
7. If you were this student, which one would you rather get?

One wrong step in the maths loses the pair, whatever the other answers are: then give
question 7 to the other reply. If both have one, write same.

Some of our replies can be recognised, for example a fixed text that says "אצלנו באתר"
or a note that the answer was cut off. Mark those pairs, and count them separately.

## Reading the result

- Report wins, losses and "same" for each chat, and every pair we lost.
- 14 pairs show large differences only. A result such as 8 to 6 proves nothing.
- Both replies come from our own free model. This does not say how we do against a
  stronger paid chatbot.
- Two pairs ask the same question for a weak and a strong student. Compare our two
  replies with each other too: if they are nearly the same, we do not adapt.
