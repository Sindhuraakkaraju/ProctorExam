// Creates (or resets the password of) a MANAGEMENT account — the institution authority that
// approves faculty registrations. Public registration can never create one.
//   npm run create-management -- --username coe --email coe@college.edu --password '<strong password>' --name 'Controller of Examinations' [--employee-id EMP-001] [--designation 'Controller of Examinations']
process.env.CREATE_ROLE = 'management';
await import('./createAdmin.js');
