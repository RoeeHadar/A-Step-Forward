# Teacher tools: design

**Why.** Roee (Dec 31, 2026): teachers should be able to check students, their progress and status, give them tasks and check them, write tests for one student or a class from given material, and get help checking each student's test.

**Approved by Roee, Dec 31:** the mockup https://claude.ai/artifact/SQqgEccs9bnFFHxCHPsHTd, with the option "Build it, tests solved on the site. Students type answers on the site, and it suggests points for you to approve. Built in two parts: classes and tasks first, then tests."

## Approaches considered

1. Tests solved on the site only (picked): typed answers are already collected and graded.
2. Also paper tests and photos: the configured models read text only.

## Part 1: classes and tasks (this change)

- A class is a name and a set of the teacher's connected students. "All students" always exists. A student can be in several classes.
- The class page shows students by topics: strong, on the way, struggling, or "not enough answers yet". It uses the shared student picture, so a teacher sees the same standing the student sees. A standing is shown only on solid evidence (three answers or more).
- A task goes to a class, some students or one. Kinds: a lesson, practice (a topic and a number of questions), or the teacher's own words. It may have a due time and a note.
- Practice is counted from real answers, over several sittings. A lesson is done when the student marks it read. An own-words task is done when the student sends an answer; the teacher can reply.
- Tasks come first on the student's page.
- Every read and write needs an accepted teacher link. When the link ends, the tasks disappear for both.
- The teacher no longer sees chats, notes the chat agents wrote, the shared persona text or the background the student wrote at sign-up. The student is told what the teacher sees.

Not included: the five languages (their design is not approved), any AI call.

## Part 2: tests (next change)

A draft written from site topics or the teacher's material, edited and approved by the teacher; answers graded as suggestions; results sealed until the teacher releases them.

## Data

`teacher_classes`, `teacher_class_members`, `teacher_tasks`, `teacher_task_students` (migration 0026). `teacher_task_students.session_ids` points at `practice_sessions`, which is not changed. Until the migration has run, reads return nothing and writes fail and the page says nothing was sent.
