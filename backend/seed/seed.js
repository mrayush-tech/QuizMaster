require('dotenv').config();
const mongoose = require('mongoose');
const { ensureAdmin } = require('../utils/ensureAdmin');
const User = require('../models/User');
const Category = require('../models/Category');
const Question = require('../models/Question');

// Each question: [questionText, [4 options], indexOfCorrectOption (0-3)]
const data = {
  Java: {
    description: 'Core Java: OOP, collections, exceptions and basics',
    questions: [
      ['Which keyword is used to inherit a class in Java?', ['implements', 'extends', 'inherits', 'super'], 1],
      ['What is the default value of an int instance variable in Java?', ['0', 'null', 'undefined', 'Garbage value'], 0],
      ['Which of the following is NOT a primitive data type in Java?', ['int', 'boolean', 'String', 'char'], 2],
      ['What does JVM stand for?', ['Java Variable Machine', 'Java Virtual Machine', 'Java Verified Machine', 'Joint Virtual Machine'], 1],
      ['Which method is the entry point of a Java program?', ['start()', 'main()', 'run()', 'init()'], 1],
      ['Which collection class does NOT allow duplicate elements?', ['ArrayList', 'LinkedList', 'HashSet', 'Vector'], 2],
      ['Which keyword prevents a method from being overridden?', ['static', 'final', 'abstract', 'const'], 1],
      ['Which of the following is a checked exception?', ['NullPointerException', 'ArithmeticException', 'IOException', 'ArrayIndexOutOfBoundsException'], 2],
      ['Which access modifier is the most restrictive?', ['public', 'protected', 'default', 'private'], 3],
      ['Method overloading is an example of which concept?', ['Runtime polymorphism', 'Compile-time polymorphism', 'Encapsulation', 'Abstraction'], 1],
    ],
  },
  DBMS: {
    description: 'Database Management Systems: SQL, normalization, transactions',
    questions: [
      ['Which SQL command removes a table along with its structure and data?', ['DELETE', 'TRUNCATE', 'DROP', 'REMOVE'], 2],
      ['Which statement about a primary key is correct?', ['It can contain duplicate values', 'It uniquely identifies each row and cannot be NULL', 'It can be NULL', 'A table can have many primary keys'], 1],
      ["In ACID properties, what does 'A' stand for?", ['Atomicity', 'Accuracy', 'Availability', 'Authorization'], 0],
      ['Which normal form removes partial dependency?', ['1NF', '2NF', '3NF', 'BCNF'], 1],
      ['Which SQL clause is used to filter groups created by GROUP BY?', ['WHERE', 'ORDER BY', 'HAVING', 'LIMIT'], 2],
      ['What is a foreign key?', ['A key that refers to the primary key of another table', 'A key that is always NULL', 'A key used only for sorting', 'A key that encrypts data'], 0],
      ['Which of these is a DDL command?', ['SELECT', 'INSERT', 'CREATE', 'UPDATE'], 2],
      ['Which join returns all rows from the left table and matching rows from the right table?', ['INNER JOIN', 'LEFT JOIN', 'CROSS JOIN', 'SELF JOIN'], 1],
      ['In an ER diagram, a rectangle represents which component?', ['Attribute', 'Entity', 'Relationship', 'Key'], 1],
      ['Which of the following is an aggregate function in SQL?', ['CONCAT', 'COUNT', 'UPPER', 'ROUND'], 1],
    ],
  },
  'Operating Systems': {
    description: 'Operating System concepts: scheduling, memory, deadlocks',
    questions: [
      ['What is the core part of an operating system called?', ['Shell', 'Kernel', 'Compiler', 'BIOS'], 1],
      ['Which scheduling algorithm selects the process with the smallest burst time?', ['FCFS', 'SJF', 'Round Robin', 'Multilevel Queue'], 1],
      ['Which of the following is a necessary condition for deadlock?', ['Mutual exclusion', 'Preemption', 'Spooling', 'Paging'], 0],
      ['What is virtual memory?', ['Using disk space as an extension of RAM', 'A faster type of cache', 'Memory inside the CPU', 'Read-only memory'], 0],
      ['Which of the following is a page replacement algorithm?', ['SJF', 'LRU', 'SCAN', "Banker's"], 1],
      ['A process waiting for an I/O operation to complete is in which state?', ['New', 'Ready', 'Waiting (Blocked)', 'Terminated'], 2],
      ['What is a semaphore mainly used for?', ['Process synchronization', 'Memory allocation', 'File compression', 'Disk formatting'], 0],
      ['What is thrashing?', ['Excessive paging that reduces CPU utilization', 'A CPU overheating problem', 'Deleting temporary files', 'A type of virus'], 0],
      ['Which scheduling algorithm uses a time quantum?', ['FCFS', 'SJF', 'Round Robin', 'Priority (non-preemptive)'], 2],
      ["What is the Banker's algorithm used for?", ['Deadlock avoidance', 'CPU scheduling', 'Page replacement', 'Disk scheduling'], 0],
    ],
  },
};

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to MongoDB');

  // NON-DESTRUCTIVE: this script only ADDS what is missing. It never deletes or overwrites tests, attempts, results,
  // questions or categories (older versions wiped them on every run, which is why teachers lost their tests).
  for (const [name, info] of Object.entries(data)) {
    let category = await Category.findOne({ name });
    if (!category) category = await Category.create({ name, description: info.description });

    const existing = new Set((await Question.find({ category: category._id, test: null }).select('questionText')).map((q) => q.questionText));
    const missing = info.questions.filter(([questionText]) => !existing.has(questionText));
    if (missing.length) {
      await Question.insertMany(missing.map(([questionText, options, correctAnswer]) => ({ category: category._id, questionText, options, correctAnswer })));
    }
    console.log(`${name}: ${missing.length} question(s) added, ${info.questions.length - missing.length} already there`);
  }

  // The single admin comes only from ADMIN_EMAIL / ADMIN_PASSWORD in .env (no built-in default password)
  const adminResult = await ensureAdmin();
  console.log(adminResult.created ? `Admin created: ${adminResult.email}` : adminResult.reason === 'exists' ? 'Admin already exists' : 'No admin created: set ADMIN_EMAIL and ADMIN_PASSWORD in .env (then run: npm run admin:create)');

  // Demo student for quick testing
  if (!(await User.findOne({ email: 'student@quizmaster.com' }))) {
    await User.create({
      name: 'Demo Student', email: 'student@quizmaster.com', password: 'Student@123', role: 'student',
    });
    console.log('Demo student created: student@quizmaster.com');
  }

  // Demo teacher for quick testing
  if (!(await User.findOne({ email: 'teacher@quizmaster.com' }))) {
    await User.create({
      name: 'Demo Teacher', email: 'teacher@quizmaster.com', password: 'Teacher@123', role: 'teacher',
    });
    console.log('Demo teacher created: teacher@quizmaster.com');
  }

  await mongoose.disconnect();
  console.log('Seeding complete');
};

run().catch((err) => {
  console.error('Seeding failed:', err.message);
  process.exit(1);
});
