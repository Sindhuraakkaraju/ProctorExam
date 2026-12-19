// Seed content: demo accounts (SRS FR-01, project team as candidates) and the sample
// exams from SRS §12. correctAnswer is the 0-based index into options.
// Generic demo accounts only — no real student names, registration numbers or staff names.
// Each can sign in with its username, email or (students) student ID.
// example.com is a reserved domain, so these addresses can never belong to a real person.
export const seedUsers = [
  // Original demo accounts (kept for existing installations and the automated tests).
  // The demo administrator has all-department access. Demo students are placed in classes of
  // the default academic structure (if those departments exist) so filters have data.
  { name: 'Demo Faculty', username: 'admin', email: 'faculty@example.com', password: 'admin123', role: 'admin', accessScope: 'all' },
  { name: 'Demo Student', username: 'student', email: 'student@example.com', studentId: 'STU001', password: 'student123', role: 'student', academic: { department: 'CSE', section: 'A', batch: 0 } },
  { name: 'Demo Student Two', username: 'student2', email: 'student2@example.com', studentId: 'STU002', password: 'student123', role: 'student', academic: { department: 'CSE', section: 'B', batch: 0 } },
  { name: 'Demo Student Three', username: 'student3', email: 'student3@example.com', studentId: 'STU003', password: 'student123', role: 'student', academic: { department: 'ECE', section: 'A', batch: 1 } },
];

// The three demonstration accounts (one per role) plus a pending faculty registration that
// management can approve during a demonstration. Created once per database, only when demo
// seeding is enabled; refused at sign-in in production (see middleware/auth.js).
export const demoRoleUsers = [
  { name: 'Demo Student Account', username: 'demo_student', email: 'demo.student@example.com', studentId: 'DEMO2026001', password: 'Student@123', role: 'student', academic: { department: 'CSE', section: 'A', batch: 1 }, extra: { yearOfStudy: 3, semester: 5, branch: 'Computer Science and Engineering' } },
  { name: 'Demo Faculty Account', username: 'demo_faculty', email: 'demo.faculty@example.com', employeeId: 'DEMO-FAC-01', password: 'Faculty@123', role: 'admin', accessScope: 'assigned', assign: [{ department: 'CSE' }], extra: { designation: 'Assistant Professor' } },
  { name: 'Demo Management Account', username: 'management', email: 'management@example.com', employeeId: 'DEMO-MGT-01', password: 'Management@123', role: 'management', extra: { designation: 'Controller of Examinations' } },
  { name: 'Demo Pending Faculty', username: 'demo_pending_faculty', email: 'demo.pending@example.com', employeeId: 'DEMO-FAC-02', password: 'Pending@123', role: 'admin', status: 'pending', accessScope: 'assigned', home: 'ECE', extra: { designation: 'Lecturer', registeredVia: 'self-registration' } },
];

const q = (topic, questionText, options, correctAnswer, explanation, marks = 1, difficulty = 'medium') => ({
  type: 'mcq', topic, questionText, options, correctAnswer, explanation, marks, difficulty,
});

export const seedExams = [
  {
    title: 'Data Structures and Algorithms',
    subject: 'Data Structures',
    description: 'Arrays, linked lists, stacks, queues, trees, sorting and searching.',
    duration: 20,
    passPercentage: 40,
    questions: [
      q('Arrays', 'What is the time complexity of accessing an element by index in an array?', ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'], 0, 'Arrays store elements contiguously, so the address is computed directly from the index.'),
      q('Arrays', 'Inserting an element at the beginning of an array of n elements requires, in the worst case:', ['O(1) shifts', 'O(log n) shifts', 'O(n) shifts', 'No shifts'], 2, 'Every existing element must move one position to the right.'),
      q('Linked Lists', 'Which operation is O(1) in a singly linked list when a head pointer is given?', ['Access the last node', 'Insert at the head', 'Search for a value', 'Delete the last node'], 1, 'Inserting at the head only changes the new node\'s next pointer and the head pointer.'),
      q('Linked Lists', 'Floyd\'s tortoise-and-hare algorithm is used to:', ['Sort a linked list', 'Reverse a linked list', 'Detect a cycle in a linked list', 'Merge two linked lists'], 2, 'Two pointers moving at different speeds meet only if a cycle exists.'),
      q('Stacks', 'Which data structure is used to evaluate a postfix expression?', ['Queue', 'Stack', 'Heap', 'Graph'], 1, 'Operands are pushed; each operator pops its operands and pushes the result.'),
      q('Queues', 'In a circular queue of size n implemented with an array, the queue is full when:', ['front == rear', '(rear + 1) % n == front', 'rear == n - 1', 'front == 0'], 1, 'One slot is kept empty to distinguish the full state from the empty state.'),
      q('Trees', 'An in-order traversal of a binary search tree produces keys in:', ['Random order', 'Descending order', 'Ascending order', 'Level order'], 2, 'Left subtree < root < right subtree, visited left-root-right.'),
      q('Trees', 'The maximum number of nodes in a binary tree of height h (root at height 0) is:', ['2^h', '2^(h+1) - 1', 'h^2', '2h + 1'], 1, 'Levels 0..h hold 1 + 2 + ... + 2^h = 2^(h+1) - 1 nodes.'),
      q('Sorting', 'Which sorting algorithm has a worst-case time complexity of O(n log n)?', ['Quick sort', 'Bubble sort', 'Merge sort', 'Insertion sort'], 2, 'Merge sort always splits evenly; quick sort degrades to O(n^2) in the worst case.'),
      q('Searching', 'Binary search requires the input array to be:', ['Sorted', 'Of even length', 'Stored in a linked list', 'Free of duplicates'], 0, 'Binary search discards half the range based on ordering, which requires sorted data.'),
    ],
  },
  {
    title: 'Database Management Systems',
    subject: 'DBMS',
    description: 'SQL, normalization, transactions, indexing, ER model and keys.',
    duration: 15,
    passPercentage: 40,
    questions: [
      q('SQL', 'Which SQL clause filters groups produced by GROUP BY?', ['WHERE', 'HAVING', 'ORDER BY', 'DISTINCT'], 1, 'WHERE filters rows before grouping; HAVING filters groups after aggregation.'),
      q('SQL', 'Which JOIN returns all rows from the left table and matching rows from the right table?', ['INNER JOIN', 'RIGHT JOIN', 'LEFT JOIN', 'CROSS JOIN'], 2, 'A LEFT (OUTER) JOIN keeps every left row and fills unmatched right columns with NULL.'),
      q('Normalization', 'A relation is in 2NF if it is in 1NF and:', ['Has no transitive dependencies', 'Has no partial dependency of non-key attributes on a candidate key', 'Every determinant is a candidate key', 'Has no multivalued dependencies'], 1, '2NF removes partial dependencies; 3NF removes transitive dependencies.'),
      q('Normalization', 'BCNF requires that for every non-trivial functional dependency X → Y:', ['Y is a prime attribute', 'X is a superkey', 'X is a foreign key', 'Y is a superkey'], 1, 'In BCNF every determinant must be a superkey.'),
      q('Transactions', 'The "I" in ACID stands for:', ['Integrity', 'Isolation', 'Indexing', 'Inheritance'], 1, 'Isolation ensures concurrent transactions do not interfere with each other.'),
      q('Transactions', 'A "dirty read" occurs when a transaction reads:', ['Data that was committed', 'Data written by another uncommitted transaction', 'An index page', 'Data from a backup'], 1, 'Reading uncommitted changes that may later be rolled back is a dirty read.'),
      q('Indexing', 'Which index structure is most commonly used by relational databases for range queries?', ['Hash index', 'B+ tree', 'Bitmap of primary keys', 'Linked list'], 1, 'B+ tree leaves are linked in key order, making range scans efficient.'),
      q('ER Model', 'In an ER diagram, a weak entity set is one that:', ['Has no attributes', 'Cannot be uniquely identified by its own attributes alone', 'Has only one instance', 'Participates in no relationships'], 1, 'A weak entity depends on an identifying (owner) entity plus its partial key.'),
      q('Keys', 'A foreign key is an attribute that:', ['Uniquely identifies each row in its own table', 'References the primary key of another (or the same) table', 'Can never be NULL', 'Is automatically indexed in all DBMSs'], 1, 'Foreign keys enforce referential integrity by referencing a candidate/primary key.'),
      q('Keys', 'A minimal superkey is called a:', ['Candidate key', 'Composite key', 'Foreign key', 'Surrogate key'], 0, 'A candidate key is a superkey from which no attribute can be removed.'),
    ],
  },
  {
    title: 'Computer Networks',
    subject: 'Computer Networks',
    description: 'OSI model, TCP/IP, routing, HTTP, DNS and network security.',
    duration: 15,
    passPercentage: 40,
    questions: [
      q('OSI Model', 'Which OSI layer is responsible for routing packets between networks?', ['Data Link', 'Network', 'Transport', 'Session'], 1, 'Layer 3 (Network) handles logical addressing and routing.'),
      q('OSI Model', 'How many layers does the OSI reference model have?', ['4', '5', '7', '8'], 2, 'Physical, Data Link, Network, Transport, Session, Presentation, Application.'),
      q('TCP/IP', 'TCP establishes a connection using a:', ['Two-way handshake', 'Three-way handshake', 'Four-way handshake', 'No handshake'], 1, 'SYN, SYN-ACK, ACK.'),
      q('TCP/IP', 'Which protocol is connectionless and does not guarantee delivery?', ['TCP', 'UDP', 'FTP', 'SMTP'], 1, 'UDP sends datagrams without connection setup, acknowledgements or retransmission.'),
      q('Routing', 'OSPF is an example of a:', ['Distance-vector routing protocol', 'Link-state routing protocol', 'Path-vector routing protocol', 'Static routing method'], 1, 'OSPF floods link-state advertisements and runs Dijkstra\'s shortest path algorithm.'),
      q('Routing', 'The "count to infinity" problem is associated with:', ['Link-state routing', 'Distance-vector routing', 'Flooding', 'Source routing'], 1, 'Distance-vector routers converge slowly after link failures, causing count-to-infinity.'),
      q('HTTP', 'Which HTTP status code means "Not Found"?', ['200', '301', '404', '500'], 2, '404 indicates the server cannot find the requested resource.'),
      q('HTTP', 'Which HTTP method is defined as idempotent and is normally used to replace a resource?', ['POST', 'PUT', 'CONNECT', 'PATCH'], 1, 'Repeating the same PUT request leaves the resource in the same state.'),
      q('DNS', 'DNS primarily translates:', ['MAC addresses to IP addresses', 'Domain names to IP addresses', 'IP addresses to port numbers', 'URLs to file paths'], 1, 'ARP maps IP to MAC; DNS maps names to IP addresses.'),
      q('Network Security', 'Which of these uses asymmetric (public-key) cryptography?', ['AES', 'DES', 'RSA', 'RC4'], 2, 'RSA uses a public/private key pair; AES, DES and RC4 are symmetric ciphers.'),
    ],
  },
  {
    title: 'Quick Demo Quiz (2 minutes)',
    subject: 'Mixed',
    description: 'A short quiz for demonstrating the timer warning and automatic submission at zero.',
    duration: 2,
    passPercentage: 40,
    maxAttempts: 3,
    questions: [
      q('Stacks', 'A stack follows which principle?', ['FIFO', 'LIFO', 'Priority order', 'Random access'], 1, 'Last In, First Out.'),
      q('Queues', 'A queue follows which principle?', ['FIFO', 'LIFO', 'Sorted order', 'Random access'], 0, 'First In, First Out.'),
      q('SQL', 'Which SQL command removes all rows from a table but keeps its structure?', ['DROP', 'TRUNCATE', 'ALTER', 'CREATE'], 1, 'TRUNCATE deletes all rows; DROP removes the table itself.'),
      q('DNS', 'Which port does DNS commonly use?', ['21', '25', '53', '80'], 2, 'DNS uses port 53 (UDP and TCP).'),
      q('Searching', 'Linear search on n elements takes, in the worst case:', ['O(1)', 'O(log n)', 'O(n)', 'O(n^2)'], 2, 'Every element may need to be checked once.'),
    ],
  },
];

// Sample exam mixing MCQs with coding problems. Hidden tests are never sent to students.
const coding = (fields) => ({ type: 'coding', languages: ['python', 'java', 'javascript'], timeLimitSec: 2, memoryLimitMb: 128, ...fields });

seedExams.push({
  title: 'Programming Fundamentals (MCQ + Coding)',
  subject: 'Programming',
  description: 'Two MCQs and two coding problems. Coding answers are executed by the configured code-execution service.',
  duration: 30,
  passPercentage: 40,
  maxAttempts: 2,
  codeSubmissionLimit: 5,
  questions: [
    q('Complexity', 'What is the time complexity of a single loop over n elements that does O(1) work per iteration?', ['O(1)', 'O(log n)', 'O(n)', 'O(n^2)'], 2, 'n iterations of constant work is linear time.', 1, 'easy'),
    q('Strings', 'In most languages, strings that cannot be modified after creation are called:', ['Mutable', 'Immutable', 'Volatile', 'Static'], 1, 'Immutable objects cannot change state after construction (e.g. Java and Python strings).', 1, 'easy'),
    coding({
      topic: 'Strings',
      difficulty: 'easy',
      marks: 5,
      title: 'Reverse the Words',
      questionText: 'Given a line of text containing words separated by one or more spaces, print the words in reverse order separated by a single space.',
      inputFormat: 'A single line containing at least one word.',
      outputFormat: 'The words in reverse order, separated by single spaces.',
      constraints: '1 ≤ length of line ≤ 10^4. Words contain only letters and digits.',
      examples: [
        { input: 'hello world', output: 'world hello', explanation: 'Two words swapped.' },
        { input: 'the quick brown fox', output: 'fox brown quick the', explanation: '' },
      ],
      hiddenTests: [
        { input: 'single', output: 'single' },
        { input: '  many   spaces here  ', output: 'here spaces many' },
        { input: 'a b c d e f', output: 'f e d c b a' },
      ],
      starterCode: {
        python: 'line = input()\n# print the words in reverse order\n',
        java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        String line = sc.nextLine();\n        // print the words in reverse order\n    }\n}\n',
        javascript: "const line = require('fs').readFileSync(0, 'utf8');\n// print the words in reverse order\n",
      },
    }),
    coding({
      topic: 'Arrays',
      difficulty: 'medium',
      marks: 10,
      title: 'Maximum Subarray Sum',
      questionText: 'Given an array of n integers, print the largest possible sum of a contiguous, non-empty subarray.',
      inputFormat: 'First line: integer n. Second line: n space-separated integers.',
      outputFormat: 'A single integer — the maximum subarray sum.',
      constraints: '1 ≤ n ≤ 10^5, −10^4 ≤ a[i] ≤ 10^4.',
      examples: [
        { input: '9\n-2 1 -3 4 -1 2 1 -5 4', output: '6', explanation: 'The subarray [4, -1, 2, 1] has sum 6.' },
        { input: '1\n5', output: '5', explanation: '' },
      ],
      hiddenTests: [
        { input: '5\n-3 -1 -4 -2 -5', output: '-1' },
        { input: '6\n1 2 3 4 5 6', output: '21' },
        { input: '7\n5 -9 6 -2 3 -1 2', output: '8' },
        { input: '4\n0 0 0 0', output: '0' },
      ],
      starterCode: {
        python: 'n = int(input())\na = list(map(int, input().split()))\n# print the maximum subarray sum\n',
        java: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        int n = sc.nextInt();\n        int[] a = new int[n];\n        for (int i = 0; i < n; i++) a[i] = sc.nextInt();\n        // print the maximum subarray sum\n    }\n}\n',
        javascript: "const data = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\nconst n = data[0];\nconst a = data.slice(1, n + 1);\n// print the maximum subarray sum\n",
      },
    }),
  ],
});
