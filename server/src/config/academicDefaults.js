// Default academic structure, inserted ONCE into an empty database (migration
// 2026-10-22-01). After that, administrators manage departments, sections and batches in
// the app (Faculty console → Academic structure); editing this file does not change an
// existing database. Adjust it before the first start if your institution differs.
export const DEFAULT_DEPARTMENTS = [
  { code: 'CSE', name: 'Computer Science and Engineering' },
  { code: 'IT', name: 'Information Technology' },
  { code: 'ECE', name: 'Electronics and Communication Engineering' },
  { code: 'EEE', name: 'Electrical and Electronics Engineering' },
  { code: 'MECH', name: 'Mechanical Engineering' },
  { code: 'CIVIL', name: 'Civil Engineering' },
];
export const DEFAULT_SECTIONS = ['A', 'B', 'C'];
export const PROGRAM_YEARS = 4;

// The four batches currently studying, e.g. in October 2026: 2023-2027 … 2026-2030.
// The academic year is assumed to start in June.
export function defaultBatches(now = new Date()) {
  const startOfCurrentYear = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: PROGRAM_YEARS }, (_, i) => {
    const startYear = startOfCurrentYear - (PROGRAM_YEARS - 1) + i;
    return { label: `${startYear}-${startYear + PROGRAM_YEARS}`, startYear, endYear: startYear + PROGRAM_YEARS };
  });
}
