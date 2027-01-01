/**
 * Fills an EMPTY test database with an institute in mid-year: 3 branches, 50 lecturers, 10,500 students with their parents, classes, sessions,
 * attendance, invoices, payments, signed receipts, commission and payouts, exams, content, notices and messages. Dates are set around today.
 * For testing only. After `db:migrate`, and before or after `create-admin`:
 *
 *   read -rs DEMO_PASSWORD; export DEMO_PASSWORD        # 10+ characters: the password of every demo login
 *   export RECEIPT_SECRET=...                           # the same value the admin app and portal use, or receipts will not verify
 *   DATABASE_URL_DIRECT=... CONFIRM_SEED=yes bun run --cwd packages/api seed-institute
 *
 * It refuses when NODE_ENV is production or when the database already has a student. Everything is one transaction: it either all goes in or none.
 * Phone numbers start 000, which no network uses, and emails are @example.com, so nothing can reach a real person. No message is left queued.
 * With the four R2_* settings, a placeholder image is uploaded for each payment slip waiting to be checked.
 * STUDENT_COUNT changes the size (default 10500).
 */
import { hashPassword } from "@workspace/auth";
import { createDb } from "@workspace/db/client";
import { seedDefaults } from "@workspace/db/seed";
import { buildSnapshot, canonicalize, hmacSigner, sha256 } from "@workspace/domain";
import { randomBytes } from "node:crypto";
import { createR2Store } from "../src/storage";

const env = process.env;
const url = env.DATABASE_URL_DIRECT?.trim() || env.DATABASE_URL;
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
if (env.NODE_ENV === "production") fail("Refusing to write demo data with NODE_ENV=production.");
if (!url) fail("Set DATABASE_URL_DIRECT (or DATABASE_URL).");
if (env.CONFIRM_SEED !== "yes") fail("This fills the database with made-up records. Set CONFIRM_SEED=yes to go on.");
if ((env.DEMO_PASSWORD ?? "").length < 10) fail("Set DEMO_PASSWORD (10 or more characters).");
if ((env.RECEIPT_SECRET ?? "").length < 16) fail("Set RECEIPT_SECRET to the value the apps use.");
const STUDENTS = Number(env.STUDENT_COUNT ?? 10500);
if (!Number.isInteger(STUDENTS) || STUDENTS < 200 || STUDENTS > 50000) fail("STUDENT_COUNT must be between 200 and 50000.");

const { db, client } = createDb(url!);
const started = Date.now();
const step = (label: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s  ${label}`);

const [existing] = await client`SELECT to_regclass('public.student') AS t`;
if (!existing?.t) fail("No tables yet. Run `bun run db:migrate` first.");
if ((await client`SELECT 1 FROM student LIMIT 1`).length > 0) fail("This database already has students. The demo data only goes into an empty one.");
if ((await client`SELECT 1 FROM organization`).length === 0) {
  await seedDefaults(db, { organizationName: env.ORG_NAME ?? "Sample Institute", type: "institution", defaultBranchName: "Nugegoda" });
}
const passwordHash = await hashPassword(env.DEMO_PASSWORD!);
const slipKeys: string[] = [];

/** `SET-UP`: everything below is ordinary SQL that runs inside the database, so little travels over the network. */
const SETUP = `
SET LOCAL TIME ZONE 'Asia/Colombo';
SELECT setseed(0.42);

CREATE TEMP TABLE k ON COMMIT DROP AS SELECT current_date AS today, date_trunc('month', current_date)::date AS month, ${STUDENTS}::int AS students;

UPDATE organization SET enabled_modules = enabled_modules || '{"parent_portal":true,"lecturer_portal":true,"online_exams":true,"content_store":true,"commissions":true,"fee_exceptions":true}'::jsonb;

-- Branches and their bank accounts
CREATE TEMP TABLE br (i int PRIMARY KEY, id uuid, name text) ON COMMIT DROP;
INSERT INTO br SELECT 0, id, name FROM branch WHERE is_default;
INSERT INTO br VALUES (1, gen_random_uuid(), 'Kandy'), (2, gen_random_uuid(), 'Galle');
INSERT INTO branch (id, organization_id, name, address, phone) SELECT br.id, o.id, br.name, '24 Main Street, ' || br.name, '0000000000' FROM br, organization o WHERE br.i > 0;
INSERT INTO receipt_counter (branch_id) SELECT id FROM br ON CONFLICT DO NOTHING;
CREATE TEMP TABLE bank ON COMMIT DROP AS SELECT gen_random_uuid() AS id, i AS branch_i, id AS branch_id FROM br;
INSERT INTO bank_account (id, branch_id, bank_name, branch_name, account_name, account_number)
SELECT bank.id, bank.branch_id, 'Sample Bank', br.name, 'Sample Institute (test)', '00000000' || bank.branch_i FROM bank JOIN br ON br.i = bank.branch_i;

-- Staff: one login for each office role in each branch
CREATE TEMP TABLE staff ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, br.i AS branch_i, br.id AS branch_id, r.id AS role_id, r.name AS role, r.name || '.' || lower(br.name) AS username
FROM br, role r WHERE r.name NOT IN ('root_admin', 'lecturer');
INSERT INTO "user" (id, username, name, email) SELECT id, username, initcap(replace(role, '_', ' ')) || ' (' || split_part(username, '.', 2) || ')', username || '@example.com' FROM staff;
INSERT INTO staff_role_assignment (user_id, role_id, branch_id) SELECT id, role_id, branch_id FROM staff;

-- Names
CREATE TEMP TABLE names ON COMMIT DROP AS SELECT
  ARRAY['Kasun','Nuwan','Tharindu','Sahan','Dilshan','Isuru','Chamod','Pasindu','Ravindu','Kavindu','Ashen','Yasiru','Mohamed','Ahamed','Praveen','Vithushan','Sandun','Hasitha','Dineth','Manuja'] AS boys,
  ARRAY['Nimali','Sanduni','Tharushi','Kavindi','Hiruni','Sachini','Dinithi','Amaya','Senuri','Methmi','Fathima','Aisha','Piyumi','Ishara','Thilini','Oshadi','Vishmi','Anushka','Rashmi','Yasodha'] AS girls,
  ARRAY['Perera','Fernando','Silva','de Silva','Jayasinghe','Bandara','Wickramasinghe','Gunawardena','Dissanayake','Rathnayake','Herath','Kumara','Weerasinghe','Senanayake','Karunaratne','Nazeer','Rizwan','Sivakumar','Rajendran','Mendis','Liyanage','Ekanayake','Amarasinghe','Abeysekera'] AS lasts;

-- Subjects, grades, terms
CREATE TEMP TABLE sub (i int PRIMARY KEY, id uuid, name text, al boolean) ON COMMIT DROP;
INSERT INTO sub SELECT ord - 1, gen_random_uuid(), name, ord > 6
FROM unnest(ARRAY['Mathematics','Science','English','Sinhala','ICT','Spoken English','Combined Mathematics','Physics','Chemistry','Biology','Accounting','Economics']) WITH ORDINALITY AS x(name, ord);
INSERT INTO subject (id, code, name) SELECT id, 'SUB' || lpad(i::text, 2, '0'), name FROM sub;
CREATE TEMP TABLE grade ON COMMIT DROP AS SELECT id, ordinal AS n FROM (SELECT id, split_part(name, ' ', 2)::int AS ordinal FROM grade_level WHERE name ~ '^Grade [0-9]+$') g;
INSERT INTO academic_term (name, starts_on, ends_on, is_current)
SELECT 'Previous term', (month - interval '8 months')::date, (month - interval '4 months' - interval '1 day')::date, false FROM k
UNION ALL SELECT 'Current term', (month - interval '4 months')::date, (month + interval '4 months' - interval '1 day')::date, true FROM k
UNION ALL SELECT 'Next term', (month + interval '4 months')::date, (month + interval '8 months' - interval '1 day')::date, false FROM k;

-- 50 lecturers. The first 36 cover every subject in every branch.
CREATE TEMP TABLE lec ON COMMIT DROP AS
SELECT i, gen_random_uuid() AS id, gen_random_uuid() AS user_id, (i % 12) AS subject_i, (i / 12) % 3 AS branch_i,
       (CASE WHEN i % 2 = 0 THEN n.boys ELSE n.girls END)[1 + (i * 7) % 20] || ' ' || n.lasts[1 + (i * 5) % 24] AS full_name
FROM generate_series(0, 49) i, names n;
INSERT INTO "user" (id, username, name, email) SELECT user_id, 'teacher' || lpad((i + 1)::text, 2, '0'), full_name, 'teacher' || lpad((i + 1)::text, 2, '0') || '@example.com' FROM lec;
INSERT INTO lecturer (id, user_id, full_name, qualification, bio, portal_enabled)
SELECT id, user_id, full_name, (ARRAY['BSc','BA','BEd','MSc','MA','PGDE'])[1 + i % 6], 'Teaches ' || (SELECT name FROM sub WHERE sub.i = lec.subject_i), true FROM lec;
INSERT INTO staff_role_assignment (user_id, role_id) SELECT lec.user_id, r.id FROM lec, role r WHERE r.name = 'lecturer';
INSERT INTO lecturer_branch (lecturer_id, branch_id) SELECT lec.id, br.id FROM lec JOIN br ON br.i = lec.branch_i OR (lec.i >= 36 AND br.i = (lec.branch_i + 1) % 3);

-- Classes (grades 6 to 13), each with one weekly slot and a monthly fee
CREATE TEMP TABLE crs ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, gen_random_uuid() AS fee_id, br.i AS branch_i, br.id AS branch_id, g.n AS grade, g.id AS grade_id, sub.i AS subject_i, sub.id AS subject_id,
       'Grade ' || g.n || ' ' || sub.name AS name, 'class'::text AS kind, 'scheduled'::text AS mode,
       (CASE WHEN g.n <= 9 THEN 1500 WHEN g.n <= 11 THEN 2000 ELSE 3000 END + 100 * (sub.i % 4))::numeric(12,2) AS fee,
       row_number() OVER (ORDER BY br.i, g.n, sub.i)::int AS rn
FROM br, grade g, sub WHERE (g.n BETWEEN 6 AND 11 AND sub.i < 5) OR (g.n >= 12 AND sub.al);
-- Programs sold as one package: two with intakes and a timetable, one to follow at your own pace, per branch
INSERT INTO crs
SELECT gen_random_uuid(), gen_random_uuid(), br.i, br.id, NULL, NULL, p.subject_i, sub.id, p.name || ' (' || br.name || ')', 'program', p.mode, p.fee, 1000 + br.i * 10 + p.o
FROM br, (VALUES (1, 'Spoken English', 5, 'scheduled', 12000), (2, 'Web Design', 4, 'scheduled', 18000), (3, 'Exam Revision Videos', 0, 'self_paced', 4500)) AS p(o, name, subject_i, mode, fee), sub
WHERE sub.i = p.subject_i;
INSERT INTO course (id, subject_id, branch_id, name, kind, learning_mode, delivery_mode, attendance_enabled, status)
SELECT id, subject_id, branch_id, name, kind, mode, CASE WHEN rn % 10 = 0 THEN 'hybrid' ELSE 'physical' END, mode = 'scheduled', 'active' FROM crs;
INSERT INTO course_grade_level (course_id, grade_level_id) SELECT id, grade_id FROM crs WHERE grade_id IS NOT NULL;
CREATE TEMP TABLE teach ON COMMIT DROP AS
SELECT c.id AS course_id, l.id AS lecturer_id, l.user_id, true AS is_primary, 100::numeric(5,2) AS share
FROM crs c CROSS JOIN LATERAL (SELECT * FROM lec WHERE lec.subject_i = c.subject_i AND lec.branch_i = c.branch_i ORDER BY (lec.i / 36 + c.rn) % 2, lec.i LIMIT 1) l;
-- One class in ten is shared between two teachers, 70 to 30
CREATE TEMP TABLE co ON COMMIT DROP AS
SELECT c.id AS course_id, l.id AS lecturer_id, l.user_id FROM crs c
CROSS JOIN LATERAL (SELECT lec.* FROM lec JOIN lecturer_branch lb ON lb.lecturer_id = lec.id AND lb.branch_id = c.branch_id
                    WHERE lec.id NOT IN (SELECT lecturer_id FROM teach WHERE course_id = c.id) ORDER BY (lec.subject_i = c.subject_i) DESC, lec.i DESC LIMIT 1) l
WHERE c.rn % 10 = 3;
UPDATE teach SET share = 70 WHERE course_id IN (SELECT course_id FROM co);
INSERT INTO teach SELECT course_id, lecturer_id, user_id, false, 30 FROM co;
INSERT INTO course_lecturer (course_id, lecturer_id, is_primary, share_percent) SELECT course_id, lecturer_id, is_primary, share FROM teach;

CREATE TEMP TABLE intk ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, c.id AS course_id, c.fee_id, o, (k.month - interval '3 months' + (o - 1) * interval '4 months')::date AS starts_on
FROM crs c, generate_series(1, 2) o, k WHERE c.kind = 'program' AND c.mode = 'scheduled';
INSERT INTO intake (id, course_id, name, starts_on, ends_on, capacity, status)
SELECT id, course_id, CASE o WHEN 1 THEN 'Running intake' ELSE 'Next intake' END, starts_on, (starts_on + interval '6 months')::date, 200, CASE o WHEN 1 THEN 'running' ELSE 'open' END FROM intk;
INSERT INTO fee_structure (id, branch_id, course_id, name, is_default, billing_type, frequency)
SELECT fee_id, branch_id, id, name || ' fee', true, CASE kind WHEN 'class' THEN 'recurring' ELSE 'one_time_package' END, CASE kind WHEN 'class' THEN 'monthly' END FROM crs;
INSERT INTO fee_rate (fee_structure_id, amount, effective_from) SELECT fee_id, fee, (k.month - interval '1 year')::date FROM crs, k;

CREATE TEMP TABLE slot ON COMMIT DROP AS
SELECT course_id, intake_id, 1 + (rn % 7) AS weekday, make_time(8 + (rn / 7 % 5) * 2, 0, 0) AS starts_at, make_time(9 + (rn / 7 % 5) * 2, 45, 0) AS ends_at, 'Room ' || (1 + rn % 8) AS room
FROM (SELECT id AS course_id, NULL::uuid AS intake_id, rn FROM crs WHERE kind = 'class'
      UNION ALL SELECT i.course_id, i.id, c.rn + i.o FROM intk i JOIN crs c ON c.id = i.course_id) s;
INSERT INTO schedule_slot (course_id, intake_id, weekday, starts_at, ends_at, room) SELECT * FROM slot;

-- Students, their parents and logins
CREATE TEMP TABLE stu ON COMMIT DROP AS
SELECT n, gen_random_uuid() AS id,
       CASE WHEN n % 20 < 9 THEN 0 WHEN n % 20 < 15 THEN 1 ELSE 2 END AS branch_i,
       6 + (n * 7) % 8 AS grade,
       CASE WHEN n % 2 = 0 THEN 'male' ELSE 'female' END AS gender,
       CASE WHEN n % 7 = 0 THEN n - 1 ELSE n END AS family,
       CASE WHEN n <= 300 THEN gen_random_uuid() END AS user_id
FROM k, generate_series(1, k.students) n;
ALTER TABLE stu ADD PRIMARY KEY (id);
ALTER TABLE stu ADD COLUMN full_name text;
UPDATE stu SET full_name = (CASE WHEN gender = 'male' THEN nm.boys ELSE nm.girls END)[1 + floor(random() * 20)::int] || ' ' || nm.lasts[1 + (family * 13) % 24] FROM names nm;
INSERT INTO "user" (id, username, name) SELECT user_id, 'student' || lpad(n::text, 3, '0'), full_name FROM stu WHERE user_id IS NOT NULL;
INSERT INTO student (id, user_id, student_no, full_name, date_of_birth, gender, school_name, created_at)
SELECT id, user_id, 'STU-' || lpad(n::text, 6, '0'), full_name,
       make_date(extract(year FROM k.today)::int - grade - 6, 1 + floor(random() * 12)::int, 1 + floor(random() * 28)::int), gender,
       (ARRAY['Royal College','Visakha Vidyalaya','Ananda College','Musaeus College','Trinity College','Mahamaya College','Richmond College','Southlands College','Central College'])[1 + floor(random() * 9)::int],
       (k.month - interval '4 months') - random() * interval '500 days'
FROM stu, k;
INSERT INTO student_branch (student_id, branch_id, is_primary, joined_on) SELECT s.id, br.id, true, st.created_at::date FROM stu s JOIN br ON br.i = s.branch_i JOIN student st ON st.id = s.id;
INSERT INTO student_level (student_id, grade_level_id, from_date, reason) SELECT s.id, g.id, st.created_at::date, 'admission' FROM stu s JOIN grade g ON g.n = s.grade JOIN student st ON st.id = s.id;

CREATE TEMP TABLE fam ON COMMIT DROP AS
SELECT family, gen_random_uuid() AS id, gen_random_uuid() AS user_id, '94' || lpad(family::text, 9, '0') AS phone FROM (SELECT DISTINCT family FROM stu) f;
ALTER TABLE fam ADD PRIMARY KEY (family);
ALTER TABLE fam ADD COLUMN full_name text, ADD COLUMN relationship text;
UPDATE fam SET relationship = CASE WHEN family % 3 = 0 THEN 'father' ELSE 'mother' END;
UPDATE fam SET full_name = (CASE WHEN relationship = 'father' THEN nm.boys ELSE nm.girls END)[1 + floor(random() * 20)::int] || ' ' || nm.lasts[1 + (family * 13) % 24] FROM names nm;
INSERT INTO "user" (id, username, name, phone) SELECT user_id, 'parent-' || phone, full_name, phone FROM fam;
INSERT INTO guardian (id, user_id, full_name, phone, address, portal_enabled) SELECT id, user_id, full_name, phone, (1 + family % 200) || ' Temple Road', true FROM fam;
INSERT INTO student_guardian (student_id, guardian_id, relationship, is_primary) SELECT s.id, f.id, f.relationship, true FROM stu s JOIN fam f USING (family);

-- Enrolments: two to four classes of the student's own grade and branch, and some take a program too
CREATE TEMP TABLE enr ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, x.student_id, x.course_id, NULL::uuid AS intake_id,
       CASE WHEN x.r < 0.02 THEN 'dropped' ELSE 'active' END AS status, CASE WHEN x.r > 0.97 THEN 'restricted' ELSE 'active' END AS access_status
FROM (SELECT s.id AS student_id, c.id AS course_id, random() AS r, row_number() OVER (PARTITION BY s.id ORDER BY md5(s.n::text || c.id::text)) AS pick, 2 + s.n % 3 AS want
      FROM stu s JOIN crs c ON c.kind = 'class' AND c.branch_i = s.branch_i AND c.grade = s.grade) x
WHERE x.pick <= x.want;
INSERT INTO enr
SELECT gen_random_uuid(), s.id, c.id, i.id, 'active', 'active' FROM stu s
JOIN crs c ON c.kind = 'program' AND c.branch_i = s.branch_i AND c.rn % 10 = CASE WHEN s.n % 33 = 0 THEN 1 WHEN s.n % 33 = 11 THEN 2 ELSE 3 END
LEFT JOIN intk i ON i.course_id = c.id AND i.o = 1
WHERE s.n % 11 = 0;
CREATE INDEX ON enr (course_id);
CREATE INDEX ON enr (student_id);
INSERT INTO enrollment (id, course_id, student_id, intake_id, status, end_reason, access_status, enrolled_on, access_starts_on, access_ends_on)
SELECT e.id, e.course_id, e.student_id, e.intake_id, e.status, CASE WHEN e.status = 'dropped' THEN 'dropped' END, e.access_status,
       (k.month - interval '3 months')::date, (k.month - interval '3 months')::date, CASE WHEN e.status = 'dropped' THEN k.month END
FROM enr e, k;

-- Class sessions: eight weeks back and three ahead
CREATE TEMP TABLE ses ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, sl.course_id, sl.intake_id, d::date AS day, sl.starts_at, sl.ends_at,
       CASE WHEN random() < 0.03 THEN 'cancelled' WHEN d::date < k.today THEN 'held' ELSE 'scheduled' END AS status,
       row_number() OVER (PARTITION BY sl.course_id, sl.intake_id ORDER BY d) AS lesson
FROM slot sl, k, generate_series(k.today - 56, k.today + 21, interval '1 day') d
WHERE extract(isodow FROM d)::int = sl.weekday AND (sl.intake_id IS NULL OR sl.intake_id IN (SELECT id FROM intk WHERE o = 1));
INSERT INTO class_session (id, course_id, intake_id, session_date, starts_at, ends_at, topic, status)
SELECT id, course_id, intake_id, day, starts_at, ends_at, 'Lesson ' || lesson, status FROM ses;

CREATE TEMP TABLE att ON COMMIT DROP AS
SELECT s.id AS session_id, e.student_id, random() AS r, t.user_id AS marked_by, (s.day + s.ends_at)::timestamptz AS marked_at
FROM ses s JOIN enr e ON e.course_id = s.course_id AND e.intake_id IS NOT DISTINCT FROM s.intake_id AND e.status = 'active'
JOIN teach t ON t.course_id = s.course_id AND t.is_primary
WHERE s.status = 'held';
INSERT INTO attendance (session_id, student_id, status, attended_via, marked_by, marked_at)
SELECT session_id, student_id, CASE WHEN r < 0.85 THEN 'present' WHEN r < 0.90 THEN 'late' WHEN r < 0.98 THEN 'absent' ELSE 'excused' END,
       CASE WHEN r < 0.90 THEN 'physical' END, marked_by, marked_at FROM att;

-- Content: recordings and free notes in each class, and one book per subject sold at the desk
CREATE TEMP TABLE cont ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, c.id AS course_id, c.branch_id, t.lecturer_id, x.o, x.kind, c.name || ' - ' || x.label AS title, x.access, NULL::numeric(12,2) AS price
FROM crs c JOIN teach t ON t.course_id = c.id AND t.is_primary, (VALUES (1, 'recording', 'Lesson recording 1', 'course'), (2, 'recording', 'Lesson recording 2', 'course'), (3, 'recording', 'Revision notes', 'free_registered')) AS x(o, kind, label, access);
INSERT INTO cont
SELECT gen_random_uuid(), NULL, NULL, l.id, 9, 'physical_book', sub.name || ' workbook', 'paid', 750 + 50 * sub.i
FROM sub CROSS JOIN LATERAL (SELECT id FROM lec WHERE lec.subject_i = sub.i ORDER BY lec.i LIMIT 1) l;
INSERT INTO content_item (id, lecturer_id, kind, title, external_url, access_type, price, status)
SELECT id, lecturer_id, kind, title, CASE WHEN kind = 'recording' THEN 'https://example.com/video/' || id END, access, price, 'published' FROM cont;
INSERT INTO content_branch (content_id, branch_id) SELECT id, branch_id FROM cont WHERE branch_id IS NOT NULL
UNION ALL SELECT cont.id, br.id FROM cont, br WHERE cont.branch_id IS NULL;
INSERT INTO course_content (course_id, content_id, "position") SELECT course_id, id, o FROM cont WHERE course_id IS NOT NULL;

-- Invoices: four months of class fees, the program packages and the book sales
CREATE TEMP TABLE item ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, e.student_id, br.id AS branch_id, (k.month + m * interval '1 month')::date AS issued_on, 'recurring_fee'::text AS kind,
       c.fee AS amount, e.id AS enrollment_id, c.fee_id, e.course_id, NULL::uuid AS purchase_id,
       (k.month + m * interval '1 month')::date AS period_start, (k.month + (m + 1) * interval '1 month')::date AS period_end,
       c.name || ' - ' || to_char(k.month + m * interval '1 month', 'Mon YYYY') AS description, 'fees-' || m AS grp,
       CASE m WHEN -3 THEN 0.96 WHEN -2 THEN 0.92 WHEN -1 THEN 0.82 ELSE 0.15 END AS pay_rate
FROM enr e JOIN crs c ON c.id = e.course_id AND c.kind = 'class' JOIN br ON br.i = c.branch_i, k, generate_series(-3, 0) m
WHERE e.status = 'active' OR m < 0;
INSERT INTO item
SELECT gen_random_uuid(), e.student_id, br.id, (k.month - interval '3 months')::date, 'package_fee', c.fee, e.id, c.fee_id, e.course_id, NULL, NULL, NULL, c.name, 'package-' || e.id, 0.9
FROM enr e JOIN crs c ON c.id = e.course_id AND c.kind = 'program' JOIN br ON br.i = c.branch_i, k;
INSERT INTO item
SELECT gen_random_uuid(), s.id, br.id, k.today - (s.n % 60), 'content', cont.price, NULL, NULL, NULL, gen_random_uuid(), NULL, NULL, cont.title, 'book-' || s.n, 0.8
FROM stu s JOIN br ON br.i = s.branch_i JOIN cont ON cont.kind = 'physical_book' JOIN sub ON cont.title = sub.name || ' workbook' AND sub.i = (CASE WHEN s.grade >= 12 THEN 6 + s.n % 6 ELSE s.n % 5 END), k
WHERE s.n % 13 = 0;

CREATE TEMP TABLE inv ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, student_id, branch_id, grp, issued_on, issued_on + 14 AS due_date, sum(amount)::numeric(12,2) AS total, count(*) AS lines, max(pay_rate) AS pay_rate,
       random() AS r, 0::numeric(12,2) AS paid
FROM item GROUP BY student_id, branch_id, grp, issued_on;
CREATE UNIQUE INDEX ON inv (student_id, branch_id, grp, issued_on);
INSERT INTO invoice (id, student_id, branch_id, issued_on, due_date, subtotal, total, created_at)
SELECT id, student_id, branch_id, issued_on, due_date, total, total, issued_on::timestamptz + interval '6 hours' FROM inv;

INSERT INTO content_purchase (id, content_id, student_id, invoice_id, branch_id, channel, price, status, purchased_at)
SELECT i.purchase_id, c.id, i.student_id, v.id, i.branch_id, 'physical', i.amount, 'pending', i.issued_on::timestamptz + interval '9 hours'
FROM item i JOIN cont c ON c.kind = 'physical_book' AND c.title = i.description JOIN inv v ON v.student_id = i.student_id AND v.branch_id = i.branch_id AND v.grp = i.grp AND v.issued_on = i.issued_on WHERE i.kind = 'content';
INSERT INTO invoice_item (id, invoice_id, kind, description, amount, enrollment_id, fee_structure_id, period_start, period_end, content_purchase_id, billing_cycle, created_at)
SELECT i.id, v.id, i.kind, i.description, i.amount, i.enrollment_id, i.fee_id, i.period_start, i.period_end, i.purchase_id,
       CASE WHEN i.kind = 'recurring_fee' THEN 'monthly' END, i.issued_on::timestamptz + interval '6 hours'
FROM item i JOIN inv v USING (student_id, branch_id, grp, issued_on);
CREATE INDEX ON item (student_id, branch_id, grp, issued_on);

-- Payments that were checked and accepted. A few invoices with several lines are paid in part (the first line only).
CREATE TEMP TABLE pay ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, v.id AS invoice_id, v.student_id, v.branch_id, v.grp, v.issued_on, (v.r > v.pay_rate - 0.03 AND v.lines > 1) AS partial,
       CASE WHEN random() < 0.6 THEN 'cash' ELSE 'bank_transfer' END AS method,
       least(k.today, v.issued_on + floor(random() * 20)::int) AS paid_on
FROM inv v, k WHERE v.r <= v.pay_rate;
CREATE UNIQUE INDEX ON pay (id);
CREATE TEMP TABLE alloc ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, p.id AS payment_id, p.student_id, p.invoice_id, x.id AS item_id, x.amount, x.course_id, x.kind
FROM pay p CROSS JOIN LATERAL (
  SELECT i.id, i.amount, i.course_id, i.kind, row_number() OVER (ORDER BY i.id) AS line FROM item i
  WHERE i.student_id = p.student_id AND i.branch_id = p.branch_id AND i.grp = p.grp AND i.issued_on = p.issued_on) x
WHERE NOT p.partial OR x.line = 1;
CREATE INDEX ON alloc (payment_id);
ALTER TABLE pay ADD COLUMN amount numeric(12,2), ADD COLUMN verified_at timestamptz;
UPDATE pay SET amount = a.total FROM (SELECT payment_id, sum(amount) AS total FROM alloc GROUP BY payment_id) a WHERE a.payment_id = pay.id;
UPDATE pay SET verified_at = date_trunc('milliseconds', least(now(), paid_on::timestamptz + interval '9 hours' + random() * interval '8 hours'));

INSERT INTO payment (id, student_id, submitted_by, branch_id, payment_method_id, bank_account_id, amount, paid_on, reference_no, status, verified_by, verified_at, submitted_at)
SELECT p.id, p.student_id, CASE WHEN p.method = 'cash' THEN s.id ELSE f.user_id END, p.branch_id, pm.id, CASE WHEN p.method = 'bank_transfer' THEN bank.id END,
       p.amount, p.paid_on, CASE WHEN p.method = 'bank_transfer' THEN 'TRF' || left(replace(p.id::text, '-', ''), 12) END, 'verified', s.id, p.verified_at, p.verified_at - interval '20 minutes'
FROM pay p JOIN stu st ON st.id = p.student_id JOIN fam f ON f.family = st.family JOIN bank ON bank.branch_id = p.branch_id
JOIN staff s ON s.branch_id = p.branch_id AND s.role = 'payment_handler'
JOIN payment_method pm ON pm.type = p.method;
INSERT INTO payment_allocation (id, payment_id, student_id, invoice_id, invoice_item_id, amount, created_at)
SELECT a.id, a.payment_id, a.student_id, a.invoice_id, a.item_id, a.amount, p.verified_at FROM alloc a JOIN pay p ON p.id = a.payment_id;
UPDATE inv SET paid = p.amount FROM pay p WHERE p.invoice_id = inv.id;
UPDATE invoice SET amount_paid = inv.paid,
  status = CASE WHEN inv.paid >= inv.total THEN 'paid' WHEN inv.due_date + 7 < k.today THEN 'overdue' WHEN inv.paid > 0 THEN 'partial' ELSE 'pending' END
FROM inv, k WHERE invoice.id = inv.id;
UPDATE content_purchase SET status = 'paid' FROM invoice v WHERE v.id = content_purchase.invoice_id AND v.status = 'paid';
UPDATE content_purchase SET handed_over_at = purchased_at + interval '1 day', handed_over_by = s.id
FROM staff s WHERE s.branch_id = content_purchase.branch_id AND s.role = 'payment_handler' AND content_purchase.status = 'paid' AND random() < 0.6;

-- Bank slips waiting to be checked, and some turned down
CREATE TEMP TABLE wait ON COMMIT DROP AS
SELECT row_number() OVER ()::int AS n, gen_random_uuid() AS id, gen_random_uuid() AS file_id, x.* FROM (
  SELECT v.student_id, v.branch_id, v.total, f.user_id FROM inv v JOIN stu s ON s.id = v.student_id JOIN fam f ON f.family = s.family, k
  WHERE v.paid = 0 AND v.issued_on >= k.month - interval '1 month' ORDER BY random() LIMIT 210) x;
INSERT INTO file (id, uploaded_by, storage_key, mime_type, size_bytes) SELECT file_id, user_id, 'files/payment_slip/' || file_id || '.png', 'image/png', 68 FROM wait;
INSERT INTO payment (id, student_id, submitted_by, branch_id, payment_method_id, bank_account_id, slip_file_id, amount, paid_on, reference_no, status, rejection_reason, verified_by, verified_at, submitted_at)
SELECT w.id, w.student_id, w.user_id, w.branch_id, pm.id, bank.id, w.file_id, w.total, k.today, 'SLIP' || lpad(w.n::text, 6, '0'),
       CASE WHEN w.n <= 160 THEN 'pending_verification' ELSE 'rejected' END,
       CASE WHEN w.n > 160 THEN 'The slip is not readable. Please send it again.' END,
       CASE WHEN w.n > 160 THEN s.id END, CASE WHEN w.n > 160 THEN now() - (w.n - 160) * interval '3 hours' END,
       now() - CASE WHEN w.n <= 160 THEN w.n % 72 ELSE (w.n - 160) * 3 + 12 END * interval '1 hour'
FROM wait w JOIN bank ON bank.branch_id = w.branch_id JOIN staff s ON s.branch_id = w.branch_id AND s.role = 'payment_handler' JOIN payment_method pm ON pm.type = 'bank_transfer', k;

-- Commission (the institute keeps 30%) and teacher payouts: older months paid, last month approved or still a draft, this month not yet in one
CREATE TEMP TABLE rule ON COMMIT DROP AS SELECT gen_random_uuid() AS id, id AS lecturer_id FROM lec;
INSERT INTO commission_rule (id, lecturer_id, calc_type, commission_rate, effective_from) SELECT id, lecturer_id, 'percent', 30, (k.month - interval '1 year')::date FROM rule, k;
INSERT INTO commission_entry (payment_allocation_id, rule_id, lecturer_id, entry_type, calc_type_applied, rate_applied, share_percent_applied, basis_applied, base_amount, commission_amount, teacher_amount, created_at)
SELECT a.id, r.id, t.lecturer_id, 'accrual', 'percent', 30, t.share, 'paid', b.base, round(b.base * 0.30, 2), b.base - round(b.base * 0.30, 2), p.verified_at
FROM alloc a JOIN teach t ON t.course_id = a.course_id JOIN rule r ON r.lecturer_id = t.lecturer_id JOIN pay p ON p.id = a.payment_id
CROSS JOIN LATERAL (SELECT round(a.amount * t.share / 100, 2) AS base) b
WHERE a.kind IN ('recurring_fee', 'package_fee');
CREATE TEMP TABLE po ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, e.lecturer_id, date_trunc('month', e.created_at)::date AS start, sum(e.base_amount) AS gross, sum(e.commission_amount) AS cut, sum(e.teacher_amount) AS net
FROM commission_entry e, k WHERE e.created_at < k.month GROUP BY e.lecturer_id, date_trunc('month', e.created_at);
INSERT INTO teacher_payout (id, lecturer_id, period_start, period_end, gross_collected, commission_total, net_payable)
SELECT id, lecturer_id, start, (start + interval '1 month')::date, gross, cut, net FROM po;
UPDATE commission_entry e SET status = 'settled', payout_id = po.id FROM po WHERE po.lecturer_id = e.lecturer_id AND po.start = date_trunc('month', e.created_at)::date;
UPDATE teacher_payout t SET status = 'approved', approved_by = (SELECT id FROM staff ORDER BY role, branch_i LIMIT 1)
FROM k, rule r WHERE r.lecturer_id = t.lecturer_id AND (t.period_end < k.month OR left(r.lecturer_id::text, 1) < '8');
UPDATE teacher_payout t SET status = 'paid', paid_on = least(k.today, t.period_end + 5), payment_reference = 'PAY-' || left(t.id::text, 8) FROM k WHERE t.period_end < k.month AND t.status = 'approved';

-- Fee discounts that start next month
INSERT INTO fee_exception (enrollment_id, course_id, kind, discount_type, discount_value, effective_from, reason, created_by)
SELECT e.id, e.course_id, 'discount', 'percent', (ARRAY[10, 15, 25, 50])[1 + floor(random() * 4)::int], (k.month + interval '1 month')::date,
       (ARRAY['Sibling discount','Scholarship','Staff child','Hardship'])[1 + floor(random() * 4)::int], (SELECT id FROM staff ORDER BY role, branch_i LIMIT 1)
FROM enr e JOIN crs c ON c.id = e.course_id, k WHERE c.kind = 'class' AND e.status = 'active' ORDER BY random() LIMIT 250;

-- Paper exams: one marked and released three weeks ago, one still to come, for every class
CREATE TEMP TABLE ex ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, c.id AS course_id, t.lecturer_id, c.name || x.label AS title, k.today + x.days AS day, x.past
FROM crs c JOIN teach t ON t.course_id = c.id AND t.is_primary, (VALUES (' - Monthly test', -21, true), (' - Term test', 14, false)) AS x(label, days, past), k WHERE c.kind = 'class';
INSERT INTO exam (id, lecturer_id, title, mode, exam_date, max_marks) SELECT id, lecturer_id, title, 'paper', day, 100 FROM ex;
INSERT INTO exam_course (exam_id, course_id) SELECT id, course_id FROM ex;
UPDATE exam SET status = 'published' WHERE id IN (SELECT id FROM ex);
UPDATE exam SET status = 'closed' WHERE id IN (SELECT id FROM ex WHERE past);
INSERT INTO exam_result (exam_id, student_id, enrollment_id, course_id, marks, grade, source, released_at)
SELECT x.exam_id, x.student_id, x.enrollment_id, x.course_id, x.m, CASE WHEN x.m >= 75 THEN 'A' WHEN x.m >= 65 THEN 'B' WHEN x.m >= 55 THEN 'C' WHEN x.m >= 35 THEN 'S' ELSE 'F' END, 'manual', x.released
FROM (SELECT ex.id AS exam_id, e.student_id, e.id AS enrollment_id, e.course_id, round((25 + 70 * (random() + random()) / 2)::numeric, 0) AS m, (ex.day + 7)::timestamptz AS released
      FROM ex JOIN enr e ON e.course_id = ex.course_id AND e.status = 'active' WHERE ex.past) x;

-- Notices
CREATE TEMP TABLE nt ON COMMIT DROP AS
SELECT i, gen_random_uuid() AS id FROM generate_series(1, 30) i;
INSERT INTO notice (id, author_id, title, body, published_at)
SELECT nt.id, (SELECT id FROM staff ORDER BY role, branch_i LIMIT 1),
       (ARRAY['Holiday notice','Term test timetable','Fee reminder','Parents meeting','Class time change'])[1 + i % 5] || ' ' || i,
       'Please read this notice. Contact the office if you have a question.', now() - i * interval '2 days' FROM nt;
INSERT INTO notice_target (notice_id, target_type, target_id)
SELECT id, CASE WHEN i % 3 = 0 THEN 'grade' WHEN i % 3 = 1 THEN 'all' ELSE 'course' END,
       CASE WHEN i % 3 = 0 THEN (SELECT id FROM grade WHERE n = 6 + i % 8) WHEN i % 3 = 2 THEN (SELECT id FROM crs WHERE kind = 'class' AND rn = i) END FROM nt;

-- Messages from parents to the office and to teachers
CREATE TEMP TABLE th ON COMMIT DROP AS
SELECT gen_random_uuid() AS id, s.n, s.id AS student_id, f.user_id, br.id AS branch_id, t.lecturer_id, t.user_id AS teacher_user, e.course_id
FROM stu s JOIN fam f USING (family) JOIN br ON br.i = s.branch_i
CROSS JOIN LATERAL (SELECT course_id FROM enr WHERE enr.student_id = s.id AND status = 'active' AND intake_id IS NULL LIMIT 1) e
JOIN teach t ON t.course_id = e.course_id AND t.is_primary
WHERE s.n <= 60 OR s.n % 45 = 0;
INSERT INTO message_thread (id, subject, created_by, office_branch_id, student_id, lecturer_id, course_id)
SELECT id, CASE WHEN n % 2 = 0 THEN 'Question about fees' ELSE 'Homework question' END, user_id,
       CASE WHEN n % 2 = 0 THEN branch_id END, student_id, CASE WHEN n % 2 = 1 THEN lecturer_id END, CASE WHEN n % 2 = 1 THEN course_id END FROM th;
INSERT INTO thread_participant (thread_id, user_id) SELECT id, user_id FROM th UNION ALL SELECT id, teacher_user FROM th WHERE n % 2 = 1;
INSERT INTO message (thread_id, sender_id, body, sent_at) SELECT id, user_id, CASE WHEN n % 2 = 0 THEN 'Could you tell me the balance for this month?' ELSE 'Is there any homework for this week?' END, now() - (n % 200) * interval '1 hour' FROM th;

-- Absence messages already seen in the portal (in-app only, none waiting to be sent)
INSERT INTO notification (user_id, channel, event, event_key, payload, status, sent_at, created_at)
SELECT f.user_id, 'in_app', 'attendance_marked', 'demo-absent:' || a.session_id || ':' || a.student_id,
       jsonb_build_object('studentName', s.full_name, 'courseName', c.name, 'sessionDate', cs.day), 'sent', a.marked_at, a.marked_at
FROM att a JOIN ses cs ON cs.id = a.session_id JOIN crs c ON c.id = cs.course_id JOIN stu s ON s.id = a.student_id JOIN fam f ON f.family = s.family, k
WHERE a.r >= 0.90 AND a.r < 0.98 AND cs.day >= k.today - 14;
`;

interface PaidRow {
  id: string;
  branch_id: string;
  student_id: string;
  amount: string;
  verified_at: Date;
  allocations: { invoiceId: string; invoiceItemId: string; amount: string }[];
}

try {
  await client.begin(async (sql) => {
    step("writing people, classes, attendance and fees (a few minutes on a hosted database)");
    await sql.unsafe(SETUP);

    // Receipts are signed the way the app signs them, so they verify.
    step("signing receipts");
    const signer = hmacSigner(env.RECEIPT_SECRET!);
    const paid = (await sql.unsafe(`
      SELECT p.id, p.branch_id, p.student_id, p.amount::text, p.verified_at,
             json_agg(json_build_object('invoiceId', a.invoice_id, 'invoiceItemId', a.invoice_item_id, 'amount', a.amount::text)) AS allocations
      FROM payment p JOIN payment_allocation a ON a.payment_id = p.id WHERE p.status = 'verified' GROUP BY p.id ORDER BY p.verified_at, p.id`)) as unknown as PaidRow[];
    const counters = new Map<string, number>();
    const rows = [];
    for (const p of paid) {
      const n = (counters.get(p.branch_id) ?? 0) + 1;
      counters.set(p.branch_id, n);
      const receiptNo = String(n).padStart(6, "0");
      const allocations = [...p.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId) || a.invoiceItemId.localeCompare(b.invoiceItemId));
      const verifiedAt = new Date(p.verified_at).toISOString();
      const contentHash = sha256(canonicalize({ v: 1, receiptNo, branchId: p.branch_id, paymentId: p.id, studentId: p.student_id, amount: p.amount, verifiedAt, allocations }));
      rows.push({ payment_id: p.id, branch_id: p.branch_id, receipt_no: receiptNo, verification_code: randomBytes(18).toString("base64url"), content_hash: contentHash, signature: await signer.sign(contentHash), at: verifiedAt });
    }
    for (let i = 0; i < rows.length; i += 2000) {
      await sql.unsafe(
        `INSERT INTO receipt (payment_id, branch_id, receipt_no, verification_code, content_hash, signature, signed_at, issued_at)
         SELECT payment_id, branch_id, receipt_no, verification_code, content_hash, signature, at, at
         FROM jsonb_to_recordset($1::text::jsonb) AS x(payment_id uuid, branch_id uuid, receipt_no text, verification_code text, content_hash text, signature text, at timestamptz)`,
        [JSON.stringify(rows.slice(i, i + 2000))],
      );
    }
    for (const [branchId, n] of counters) await sql`UPDATE receipt_counter SET last_number = ${n} WHERE branch_id = ${branchId}`;

    step("online exams");
    const teachers = (await sql`SELECT t.course_id, t.lecturer_id, c.name FROM teach t JOIN crs c ON c.id = t.course_id WHERE t.is_primary AND c.kind = 'class' ORDER BY c.rn`) as unknown as { course_id: string; lecturer_id: string; name: string }[];
    const online: { exam: string; course: string; closed: boolean; questions: { id: string; keys: string[]; right: string }[] }[] = [];
    // 45 classes: 15 exams already closed and marked, 30 open now.
    for (const [index, t] of teachers.filter((_, i) => i % 2 === 0).slice(0, 45).entries()) {
      const closed = index < 15;
      const [e] = await sql.unsafe(
        `INSERT INTO exam (lecturer_id, title, mode, opens_at, closes_at, time_limit_minutes, max_attempts, max_marks)
         VALUES ($1, $2, 'online_mcq', now() - make_interval(days => $3), now() + make_interval(days => $4), 20, 1, 10) RETURNING id`,
        [t.lecturer_id, `${t.name} - Online quiz`, closed ? 20 : 2, closed ? -10 : 14],
      );
      await sql`INSERT INTO exam_course (exam_id, course_id) VALUES (${e!.id}, ${t.course_id})`;
      const questions = [];
      for (let q = 1; q <= 10; q++) {
        const body = `${t.name}: sample question ${q}. Which answer is correct?`;
        const options = [0, 1, 2, 3].map((o) => ({ body: `Option ${o + 1}`, isCorrect: o === q % 4, position: o + 1 }));
        const [row] = await sql`INSERT INTO question (lecturer_id, body, explanation) VALUES (${t.lecturer_id}, ${body}, 'Sample explanation.') RETURNING id`;
        await sql`INSERT INTO question_option ${sql(options.map((o) => ({ question_id: row!.id, body: o.body, is_correct: o.isCorrect, position: o.position })))}`;
        const snapshot = buildSnapshot({ body, imageFileId: null, explanation: "Sample explanation." }, options);
        const [eq] = await sql.unsafe(`INSERT INTO exam_question (exam_id, question_id, marks, "position", snapshot) VALUES ($1, $2, 1, $3, $4::text::jsonb) RETURNING id`, [e!.id, row!.id, q, JSON.stringify(snapshot)]);
        questions.push({ id: eq!.id as string, keys: snapshot.options.map((o) => o.key), right: snapshot.options.find((o) => o.isCorrect)!.key });
      }
      await sql`UPDATE exam SET status = 'published' WHERE id = ${e!.id}`;
      online.push({ exam: e!.id as string, course: t.course_id, closed, questions });
    }
    for (const e of online.filter((x) => x.closed)) {
      // One attempt each for 40 students of the class; about two answers in three are right.
      const answers = e.questions.map((q) => ({ id: q.id, right: q.right, wrong: q.keys.find((k) => k !== q.right)! }));
      await sql.unsafe(
        `WITH a AS (
           INSERT INTO exam_attempt (exam_id, student_id, enrollment_id, course_id, attempt_no, started_at, submitted_at, score, status)
           SELECT $1, en.student_id, en.id, en.course_id, 1, now() - interval '12 days', now() - interval '12 days' + interval '15 minutes', 0, 'graded'
           FROM enr en WHERE en.course_id = $2 AND en.status = 'active' ORDER BY en.student_id LIMIT 40
           RETURNING id, student_id, enrollment_id, course_id
         ), q AS (
           SELECT * FROM jsonb_to_recordset($3::text::jsonb) AS x(id uuid, "right" text, wrong text)
         ), ans AS (
           INSERT INTO attempt_answer (attempt_id, exam_id, exam_question_id, selected_option_key, is_correct, marks_awarded)
           SELECT y.attempt, $1, y.question, CASE WHEN y.ok THEN y."right" ELSE y.wrong END, y.ok, CASE WHEN y.ok THEN 1 ELSE 0 END
           FROM (SELECT a.id AS attempt, q.id AS question, q."right", q.wrong, random() < 0.66 AS ok FROM a, q) y
           RETURNING attempt_id, marks_awarded
         )
         SELECT 1 FROM ans LIMIT 1`,
        [e.exam, e.course, JSON.stringify(answers)],
      );
      await sql`UPDATE exam_attempt t SET score = (SELECT coalesce(sum(marks_awarded), 0) FROM attempt_answer WHERE attempt_id = t.id) WHERE t.exam_id = ${e.exam}`;
      await sql`UPDATE exam SET status = 'closed' WHERE id = ${e.exam}`;
      await sql`INSERT INTO exam_result (exam_id, student_id, enrollment_id, course_id, attempt_id, marks, source, released_at)
                SELECT exam_id, student_id, enrollment_id, course_id, id, score, 'attempt', now() - interval '9 days' FROM exam_attempt WHERE exam_id = ${e.exam}`;
    }

    step("passwords");
    // Every staff member and teacher, 300 students and the parents of the first 300 families share one password.
    await sql`
      INSERT INTO account (account_id, provider_id, user_id, password)
      SELECT id::text, 'credential', id, ${passwordHash} FROM (
        SELECT id FROM staff UNION ALL SELECT user_id FROM lec UNION ALL SELECT user_id FROM stu WHERE user_id IS NOT NULL
        UNION ALL SELECT user_id FROM (SELECT user_id FROM fam ORDER BY family LIMIT 300) p) u`;
    slipKeys.push(...((await sql`SELECT storage_key FROM file WHERE storage_key LIKE 'files/payment\\_slip/%'`) as unknown as { storage_key: string }[]).map((r) => r.storage_key));
    step("checking the rows and saving");
  });
  await client.unsafe("ANALYZE");

  const { R2_ACCOUNT_ID: accountId, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_ENDPOINT: endpoint } = env;
  if (accountId && bucket && accessKeyId && secretAccessKey) {
    step("uploading placeholder payment slips");
    const store = createR2Store({ accountId, bucket, accessKeyId, secretAccessKey, ...(endpoint ? { endpoint } : {}) });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    let failed = 0;
    for (let i = 0; i < slipKeys.length; i += 10) {
      await Promise.all(slipKeys.slice(i, i + 10).map(async (key) => {
        const res = await fetch(await store.putUrl(key, "image/png"), { method: "PUT", headers: { "content-type": "image/png" }, body: png }).catch(() => null);
        if (!res?.ok) failed++;
      }));
    }
    if (failed) console.warn(`${failed} placeholder slips could not be uploaded. The records are fine; those slips will not open.`);
  } else {
    console.log("No R2 settings, so the payment slips have no picture behind them.");
  }

  const [counts] = await client`SELECT
    (SELECT count(*) FROM student) AS students, (SELECT count(*) FROM guardian) AS parents, (SELECT count(*) FROM lecturer) AS lecturers,
    (SELECT count(*) FROM course) AS courses, (SELECT count(*) FROM enrollment) AS enrolments, (SELECT count(*) FROM class_session) AS sessions,
    (SELECT count(*) FROM attendance) AS attendance, (SELECT count(*) FROM invoice) AS invoices, (SELECT count(*) FROM payment) AS payments,
    (SELECT count(*) FROM receipt) AS receipts, (SELECT count(*) FROM commission_entry) AS commission_entries, (SELECT count(*) FROM teacher_payout) AS payouts,
    (SELECT count(*) FROM exam) AS exams, (SELECT count(*) FROM exam_result) AS results, pg_size_pretty(pg_database_size(current_database())) AS database_size`;
  step("done");
  console.table(counts);
  console.log(`
Every login below uses DEMO_PASSWORD. Staff set up an authenticator the first time.
  Office (admin app):  payment_handler.nugegoda, and the same pattern for the other roles and for kandy and galle
  Teacher (portal):    teacher01 to teacher50
  Student (portal):    student001 to student300
  Parent (portal):     phone 000 000 0001 (STU-000001), and the parents up to about 000 000 0300
The administrator is not part of this: create it with \`bun run --cwd packages/auth create-admin\`.`);
} finally {
  await client.end();
}
