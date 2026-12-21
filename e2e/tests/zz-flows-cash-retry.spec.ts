import { expect, test } from "@playwright/test";
import { stateFile } from "../lib/auth";
import { first, rows, sql } from "../lib/db";

test.use({ storageState: stateFile("root") });

// Runs last (the file name sorts after the others): it adds a student with an open invoice that the other specs' lists and counts do not expect.
test("a cash entry whose answer is lost is sent again as it was and makes one payment and one receipt", async ({ page }) => {
  const eshani = await first<{ branch_id: string; enrollment_id: string; fee_id: string }>(
    `SELECT sb.branch_id, e.id AS enrollment_id, (SELECT fee_structure_id FROM invoice_item WHERE fee_structure_id IS NOT NULL LIMIT 1) AS fee_id
       FROM student s JOIN student_branch sb ON sb.student_id = s.id JOIN enrollment e ON e.student_id = s.id WHERE s.full_name = 'Eshani Gunawardena' LIMIT 1`,
  );
  const [s] = await sql.unsafe(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('E2E-LOST', 'Lost Answer', '2010-05-01') RETURNING id`);
  await sql.unsafe(`INSERT INTO student_branch (student_id, branch_id, is_primary) VALUES ($1, $2, true)`, [s!.id, eshani!.branch_id]);
  const [enr] = await sql.unsafe(
    `INSERT INTO enrollment (course_id, student_id, intake_id, access_starts_on, access_ends_on)
       SELECT course_id, $1, intake_id, access_starts_on, access_ends_on FROM enrollment WHERE id = $2 RETURNING id`,
    [s!.id, eshani!.enrollment_id],
  );
  const [inv] = await sql.unsafe(
    `INSERT INTO invoice (student_id, branch_id, issued_on, due_date, subtotal, discount_total, total, status)
       VALUES ($1, $2, '2026-12-01', '2026-12-31', 3000, 0, 3000, 'pending') RETURNING id`,
    [s!.id, eshani!.branch_id],
  );
  await sql.unsafe(
    `INSERT INTO invoice_item (invoice_id, kind, amount, enrollment_id, fee_structure_id, description) VALUES ($1, 'package_fee', 3000, $2, $3, 'Maths package')`,
    [inv!.id, enr!.id, eshani!.fee_id],
  );

  await page.goto("/payments");
  await page.getByRole("button", { name: "Record cash" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Type at least two letters").fill("Lost Answer");
  await dialog.getByRole("list", { name: "Matching students" }).getByRole("button").first().click();
  await dialog.getByLabel("Amount (LKR)").fill("3000.00");
  await dialog.getByLabel("Reference").fill("E2E-CASH-LOST");
  await expect(dialog.getByRole("button", { name: "Record and verify" })).toBeEnabled();

  // The server records the payment, then the answer is lost on the way back.
  const seen: (string | null)[] = [];
  let lost = false;
  await page.route("**/api/v1/admin/payments/cash", async (route) => {
    seen.push(route.request().postData());
    if (!lost) {
      lost = true;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await dialog.getByRole("button", { name: "Record and verify" }).click();
  await expect(dialog.getByText("Could not reach the server")).toBeVisible();
  expect((await rows("SELECT id FROM payment WHERE reference_no = 'E2E-CASH-LOST'")).length).toBe(1);

  // The invoice is now paid, so a form rebuilt from it could not ask again; the button still sends the first request as it was.
  await expect(dialog.getByRole("button", { name: "Record and verify" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Record and verify" }).click();
  await expect(dialog).toBeHidden();
  expect(seen.length).toBe(2);
  expect(JSON.parse(seen[1]!)).toEqual(JSON.parse(seen[0]!));
  expect((await rows("SELECT id FROM payment WHERE reference_no = 'E2E-CASH-LOST'")).length).toBe(1);
  expect((await rows("SELECT r.id FROM receipt r JOIN payment p ON p.id = r.payment_id WHERE p.reference_no = 'E2E-CASH-LOST'")).length).toBe(1);
  expect((await first<{ status: string }>("SELECT status FROM invoice WHERE id = $1", [inv!.id]))?.status).toBe("paid");
});
