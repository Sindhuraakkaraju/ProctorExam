// Department-based exam access for STUDENTS.
//
// An exam linked to a catalogue subject belongs to that subject's department (exams.departmentId).
// A student sees and may start such an exam only when it belongs to the student's registered
// department (users.departmentId, read from the database on every request, so a department
// changed by authorized staff applies immediately). Exams created before the subject
// catalogue that are not linked to any department stay visible to every student, exactly as
// before. On top of this the existing rules still apply (published, schedule, attempt limits).
//
// A student who already has an attempt IN PROGRESS for an exam (for example started before
// staff changed their department) may still resume and submit that attempt; no new attempt can
// be started. Past attempts and results always remain visible to the student.
export const examInStudentDepartment = (exam, user) => !exam?.departmentId || exam.departmentId === user?.departmentId;

export function canStudentSeeExam(exam, user, { hasOpenAttempt = false } = {}) {
  if (!exam || exam.status !== 'published') return false;
  return examInStudentDepartment(exam, user) || hasOpenAttempt;
}
