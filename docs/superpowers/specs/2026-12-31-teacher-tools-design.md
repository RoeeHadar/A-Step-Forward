# Teacher tools: design

**Why.** Roee (Dec 31, 2026): teachers should be able to check students, their progress and status, give them tasks and check them, write tests for one student or a class from given material, and get help checking each student's test.

**Approved by Roee, Dec 31:** the mockup https://claude.ai/artifact/SQqgEccs9bnFFHxCHPsHTd, with the option "Build it, tests solved on the site. Students type answers on the site, and it suggests points for you to approve. Built in two parts: classes and tasks first, then tests."

## Approaches considered

1. Tests solved on the site only (picked): typed answers are already collected and graded.
2. Also paper tests and photos: the configured models read text only.

## Part 1: classes and tasks (live since Dec 31, 2026, PR 204)

- A class is a name and a set of the teacher's connected students. "All students" always exists. A student can be in several classes.
- The class page shows students by topics: strong, on the way, struggling, or "not enough answers yet". It uses the shared student picture, so a teacher sees the same standing the student sees. A standing is shown only on solid evidence (three answers or more).
- A task goes to a class, some students or one. Kinds: a lesson, practice (a topic and a number of questions), or the teacher's own words. It may have a due time and a note.
- Practice is counted from real answers, over several sittings. A lesson is done when the student marks it read. An own-words task is done when the student sends an answer; the teacher can reply.
- Tasks come first on the student's page.
- Every read and write needs an accepted teacher link. When the link ends, the tasks disappear for both.
- The teacher no longer sees chats, notes the chat agents wrote, the shared persona text or the background the student wrote at sign-up. The student is told what the teacher sees.

Not included in part 1: how each student learns best (see below), any AI call.

## Part 2: tests

- **Material.** Topics from the site, or the teacher's own text. A Word, PDF or text file is read in the browser and only its text is sent; the teacher sees and can correct it, because formulas do not always survive.
- **Questions.** From site topics, ready exam-style questions come first and the AI fills the gap. From the teacher's material, the AI writes every question. A written question is solved a second time without seeing its answer, and the draft says whether the two agreed. The teacher can edit, replace, delete or write questions.
- **One test, or a version for each student.** A version starts from what that student struggles with among the chosen topics.
- **Nothing is sent by itself.** Students see a test only after the teacher sends the draft.
- **Solving.** The clock starts when the student starts and is kept on the server. Answers are saved while typing. When time ends, what was saved is handed in. Questions reach the student without the solution or the marking notes.
- **Checking.** The AI suggests points and comments per question. The teacher sets the points. The suggestion is never the grade.
- **Sealed until released.** The student sees the grade, comments and solutions only after the teacher releases them. Release writes one ordinary row in `test_attempts`, so the student picture and the tests page read it like any other test.
- A test can be cancelled and its last starting time moved. When the teacher link ends, unreleased tests disappear for both.

Limits: the AI runs on the free plan, so a long test is written and checked one question at a time. Photos of paper tests are not read.

## How each student learns best (after part 2)

Roee, Dec 31: "It should be information for the autonomous teachers and to the teacher if this specific student using the website. The real teacher can access data as to why these languages has been chosen and suggest his own change based on evidence he has seen." The student should not be aware of the assumption.

- The teacher's page of a student shows the way the student understands best and the way they solve best, and how sure that is: a first guess, likely, or clear from the answers. The measuring is in `student-ways.ts`.
- "What this is based on" lists how many answers went well for each way (in practice: solved alone; in a test: at least 60% of the points), and the latest answers with topic, source and date.
- The teacher can suggest another way and must write what they saw. The site's teachers in the chat then explain that way first (lessons are not changed), and the page says whether the answers agree. It can be taken back.
- The student gets no notice, and no page of theirs reads any of it (`student-ways-leak.test.ts`). The line that tells a student what their teacher sees now also says "answers", which is true and names no type.

## Data

`teacher_classes`, `teacher_class_members`, `teacher_tasks`, `teacher_task_students` (migration 0026). `teacher_task_students.session_ids` points at `practice_sessions`, which is not changed. Until the migration has run, reads return nothing and writes fail and the page says nothing was sent.

Part 2 adds `teacher_tests` and `teacher_test_students` (migration 0028).
